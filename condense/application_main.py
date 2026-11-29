"""Condense application entry point.

Bundle coldchain.py beside this file and install requirements.txt. The engine
uses a persistent SQLite state/outbox file; use a persistent workspace volume
and one replica. This is a Kafka application, not an assumed Condense SDK hook.
"""

import json
import os
import signal

from kafka import KafkaConsumer, KafkaProducer, TopicPartition
try:
    from .coldchain import Engine, restore_kafka_checkpoints
except ImportError:  # standalone application_main.py with sibling module
    from coldchain import Engine, restore_kafka_checkpoints


REQUIRED_ENV = ("KAFKA_BOOTSTRAP_SERVERS", "KAFKA_USERNAME", "KAFKA_PASSWORD")


def log(message):
    print(f"[coldchain] {message}", flush=True)


def main():
    log("starting application; checking configuration")
    missing = [name for name in REQUIRED_ENV if not os.getenv(name)]
    if missing:
        raise RuntimeError(
            f"Missing required environment variables: {', '.join(missing)}"
        )

    prefix = os.getenv("TEAM_PREFIX", "git-configure_")
    group_id = os.getenv("PROCESSOR_GROUP_ID", f"{prefix}condense-processor-v2")
    offset_reset = os.getenv("KAFKA_AUTO_OFFSET_RESET", "latest")
    state_db = os.getenv(
        "PROCESSOR_STATE_DB", "/app/state/coldchain_processor.sqlite3"
    )
    security_protocol = os.getenv("KAFKA_SECURITY_PROTOCOL", "SASL_PLAINTEXT")
    bootstrap = os.environ["KAFKA_BOOTSTRAP_SERVERS"]
    username = os.environ["KAFKA_USERNAME"]

    config = dict(
        bootstrap_servers=bootstrap,
        security_protocol=security_protocol,
        sasl_mechanism="SCRAM-SHA-512",
        sasl_plain_username=username,
        sasl_plain_password=os.environ["KAFKA_PASSWORD"],
    )

    engine = Engine(state_db)
    log("restoring retained Kafka checkpoints before consuming input")
    reader = KafkaConsumer(**config, group_id=None, enable_auto_commit=False, auto_offset_reset="earliest")
    try:
        restored = restore_kafka_checkpoints(
            engine, reader, f"{prefix}cold-chain.telemetry", TopicPartition,
            timeout=float(os.getenv("CHECKPOINT_RESTORE_TIMEOUT_SECONDS", "120")),
        )
        log(f"restored {restored} vehicle checkpoints (recovery depends on topic retention)")
    finally:
        reader.close()
    consumer = KafkaConsumer(
        f"{prefix}cold-chain.temperature",
        **config,
        group_id=group_id,
        auto_offset_reset=offset_reset,
        enable_auto_commit=False,
    )
    producer = KafkaProducer(**config)
    running = True

    def stop(*_):
        nonlocal running
        running = False

    def deliver_pending():
        for event_id, outputs in engine.pending():
            for kind, suffix in (
                ("telemetry", "telemetry"),
                ("alert", "alerts"),
                ("evidence", "compliance"),
            ):
                payload = outputs[kind]
                if payload:
                    producer.send(
                        f"{prefix}cold-chain.{suffix}",
                        key=payload["vehicle_id"].encode(),
                        value=json.dumps(payload).encode(),
                    ).get(timeout=30)
            engine.acknowledge(event_id)

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)

    log(
        f"started prefix={prefix} group={group_id} offsets={offset_reset} "
        f"db={state_db} protocol={security_protocol}"
    )
    try:
        deliver_pending()
        while running:
            # One record per poll keeps offset commits behind delivered outputs.
            batches = consumer.poll(timeout_ms=1000, max_records=1)
            for messages in batches.values():
                for message in messages:
                    try:
                        engine.process(json.loads(message.value.decode()))
                    except (ValueError, UnicodeDecodeError) as exc:
                        log(f"rejected input at offset {message.offset}: {exc}")
                    try:
                        deliver_pending()
                        consumer.commit()
                    except Exception as exc:
                        log(f"delivery failed at offset {message.offset}: {exc!r}")
                        raise
    except Exception as exc:
        log(f"fatal error: {exc!r}")
        raise
    finally:
        try:
            producer.flush(timeout=30)
        finally:
            producer.close()
            consumer.close()
            engine.close()
            log("stopped")


if __name__ == "__main__":
    main()
