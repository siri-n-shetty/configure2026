"""Condense application entry point.

Bundle coldchain.py beside this file and install requirements.txt. The engine
uses a persistent SQLite state/outbox file; use a persistent workspace volume
and one replica. This is a Kafka application, not an assumed Condense SDK hook.
"""

import json
import os
import signal

from kafka import KafkaConsumer, KafkaProducer
try:
    from .coldchain import Engine
except ImportError:  # standalone application_main.py with sibling module
    from coldchain import Engine


def main():
    prefix = os.getenv("TEAM_PREFIX", "git-configure_")
    config = dict(
        bootstrap_servers=os.getenv("KAFKA_BOOTSTRAP_SERVERS", "20.219.168.118:9093"),
        security_protocol=os.getenv("KAFKA_SECURITY_PROTOCOL", "SASL_PLAINTEXT"),
        sasl_mechanism="SCRAM-SHA-512",
        sasl_plain_username=os.getenv("KAFKA_USERNAME", "git-configure"),
        sasl_plain_password=os.environ["KAFKA_PASSWORD"],
    )
    engine = Engine(os.getenv("PROCESSOR_STATE_DB", "coldchain_processor.sqlite3"))
    consumer = KafkaConsumer(
        f"{prefix}cold-chain.temperature", **config,
        group_id=f"{prefix}condense-processor", auto_offset_reset="latest",
        enable_auto_commit=False,
    )
    producer = KafkaProducer(**config)
    running = True

    def stop(*_):
        nonlocal running
        running = False

    def deliver_pending():
        for event_id, outputs in engine.pending():
            for kind, suffix in (("telemetry", "telemetry"), ("alert", "alerts"), ("evidence", "compliance")):
                payload = outputs[kind]
                if payload:
                    producer.send(
                        f"{prefix}cold-chain.{suffix}", key=payload["vehicle_id"].encode(),
                        value=json.dumps(payload).encode(),
                    ).get(timeout=30)
            engine.acknowledge(event_id)

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)
    try:
        deliver_pending()
        print("[coldchain] Event-time processor started")
        while running:
            # One record per poll keeps offset commits behind delivered outputs.
            batches = consumer.poll(timeout_ms=1000, max_records=1)
            for messages in batches.values():
                for message in messages:
                    try:
                        engine.process(json.loads(message.value.decode()))
                    except (ValueError, UnicodeDecodeError) as exc:
                        print(f"[coldchain] Rejected input at offset {message.offset}: {exc}")
                    # Delivery failures exit without committing; pending outputs
                    # are replayed with stable IDs after restart.
                    deliver_pending()
                    consumer.commit()
    finally:
        producer.flush(timeout=30)
        producer.close()
        consumer.close()
        engine.close()


if __name__ == "__main__":
    main()
