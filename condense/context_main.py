"""Condense context processor v7.

Consumes the four raw Data Simulator topics and publishes tagged context events
to the existing cold-chain alerts topic. This avoids needing new Kafka topics
and leaves ColdChain Processor v6 untouched.

Deploy with one replica and a persistent workspace volume. The small JSON state
file preserves observed-zone and summary timing across restarts.
"""

import json
import os
import signal
import tempfile
from pathlib import Path

from kafka import KafkaConsumer, KafkaProducer

try:
    from .context import CONTEXT_SOURCE, ContextRules, DEFAULT_ACTIVE_IDS, SOURCES, restore_context_checkpoints
except ImportError:  # standalone application entry point
    from context import CONTEXT_SOURCE, ContextRules, DEFAULT_ACTIVE_IDS, SOURCES, restore_context_checkpoints


REQUIRED_ENV = ("KAFKA_BOOTSTRAP_SERVERS", "KAFKA_USERNAME", "KAFKA_PASSWORD")
RAW_SUFFIXES = tuple(f"{source}-raw" for source in SOURCES)


def log(message):
    print(f"[context-v7] {message}", flush=True)


def load_state(path):
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_state(path, state):
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        "w", encoding="utf-8", dir=target.parent, delete=False
    ) as handle:
        temp_name = handle.name
        json.dump(state, handle, allow_nan=False)
    try:
        os.replace(temp_name, target)
    finally:
        if os.path.exists(temp_name):
            os.unlink(temp_name)


def main():
    missing = [name for name in REQUIRED_ENV if not os.getenv(name)]
    if missing:
        raise RuntimeError(
            f"Missing required environment variables: {', '.join(missing)}"
        )

    prefix = os.getenv("TEAM_PREFIX", "git-configure_")
    group_id = os.getenv("CONTEXT_GROUP_ID", f"{prefix}condense-context-v7")
    offset_reset = os.getenv("KAFKA_AUTO_OFFSET_RESET", "latest")
    state_file = os.getenv("CONTEXT_STATE_FILE", "/app/state/context_v7.json")
    active_ids = tuple(
        item.strip()
        for item in os.getenv("ACTIVE_VEHICLE_IDS", ",".join(DEFAULT_ACTIVE_IDS)).split(",")
        if item.strip()
    ) or DEFAULT_ACTIVE_IDS
    security_protocol = os.getenv("KAFKA_SECURITY_PROTOCOL", "SASL_PLAINTEXT")
    config = dict(
        bootstrap_servers=os.environ["KAFKA_BOOTSTRAP_SERVERS"],
        security_protocol=security_protocol,
        sasl_mechanism="SCRAM-SHA-512",
        sasl_plain_username=os.environ["KAFKA_USERNAME"],
        sasl_plain_password=os.environ["KAFKA_PASSWORD"],
    )

    rules = ContextRules(active_ids)
    rules.state = load_state(state_file)
    alerts_topic = f"{prefix}cold-chain.alerts"
    from kafka import TopicPartition
    reader = KafkaConsumer(**config, group_id=None, enable_auto_commit=False, auto_offset_reset="earliest")
    log("restoring retained context checkpoints before consuming input")
    try:
        rules.state = restore_context_checkpoints(rules.state, reader, alerts_topic, TopicPartition,
            timeout=float(os.getenv("CHECKPOINT_RESTORE_TIMEOUT_SECONDS", "120")))
    finally:
        reader.close()
    rules.observe_fleet({})  # restore discovered IDs; configured IDs are seeds, not a cap
    fleet_topic = f"{prefix}cold-chain.temperature"
    consumer = KafkaConsumer(
        *[f"{prefix}cold-chain.{suffix}" for suffix in RAW_SUFFIXES],
        fleet_topic,
        **config,
        group_id=group_id,
        auto_offset_reset=offset_reset,
        enable_auto_commit=False,
    )
    producer = KafkaProducer(**config)
    running = True
    processed = 0
    try:
        max_messages = int(os.getenv("CONTEXT_MAX_MESSAGES", "0"))
    except ValueError:
        max_messages = 0

    def stop(*_):
        nonlocal running
        running = False

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)
    log(
        f"started prefix={prefix} group={group_id} offsets={offset_reset} "
        f"source={CONTEXT_SOURCE} sink={alerts_topic}"
    )

    try:
        while running:
            batches = consumer.poll(timeout_ms=1000, max_records=1)
            for messages in batches.values():
                for message in messages:
                    processed += 1
                    source = message.topic.rsplit("-raw", 1)[0].rsplit(".", 1)[-1]
                    try:
                        raw = json.loads(message.value.decode())
                        if message.topic == fleet_topic:
                            rules.observe_fleet(raw)
                            events = []
                        else:
                            events = rules.process(source, raw)
                        for event in events:
                            producer.send(
                                alerts_topic,
                                key=event["vehicle_id"].encode(),
                                value=json.dumps(event, allow_nan=False).encode(),
                            ).get(timeout=30)
                        rules.state["_revision"] = rules.state.get("_revision", 0) + 1
                        checkpoint = {"event_type": "context_checkpoint", "source": CONTEXT_SOURCE, "state": rules.state}
                        producer.send(alerts_topic, key=b"context-checkpoint", value=json.dumps(checkpoint, allow_nan=False).encode()).get(timeout=30)
                        save_state(state_file, rules.state)
                        consumer.commit()
                    except (ValueError, UnicodeDecodeError, KeyError, TypeError) as exc:
                        log(f"rejected {source} at offset {message.offset}: {exc!r}")
                        consumer.commit()
                    except Exception as exc:
                        log(f"delivery failed at offset {message.offset}: {exc!r}")
                        raise
                    if max_messages and processed >= max_messages:
                        running = False
                        break
                if not running:
                    break
    except Exception as exc:
        log(f"fatal error: {exc!r}")
        raise
    finally:
        try:
            producer.flush(timeout=30)
        finally:
            producer.close()
            consumer.close()
            log(f"stopped processed={processed}")


if __name__ == "__main__":
    main()
