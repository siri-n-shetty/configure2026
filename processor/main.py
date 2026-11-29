"""Local Kafka runner for the same rules used by the Condense application.

Run only one of this runner and the deployed Condense application at a time.
"""

import json
import os
import signal
import sys
import time
from pathlib import Path

from confluent_kafka import Consumer, Producer, TopicPartition, KafkaError
from dotenv import load_dotenv

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "condense"))
from coldchain import Engine, event_seconds, RULE_VERSION


def restore_checkpoints(engine, config, prefix):
    """Restore a fixed Kafka topic snapshot without committing any offsets."""
    topic = f"{prefix}cold-chain.telemetry"
    reader = Consumer({**config, "group.id": f"{prefix}processor-recovery",
                       "enable.auto.commit": False, "enable.partition.eof": True})
    latest = {}
    try:
        metadata = reader.list_topics(topic=topic, timeout=15)
        topic_info = metadata.topics.get(topic)
        if topic_info is None or topic_info.error:
            raise RuntimeError(f"Checkpoint topic unavailable: {topic}")
        starts, ends = {}, {}
        for partition in topic_info.partitions:
            starts[partition], ends[partition] = reader.get_watermark_offsets(TopicPartition(topic, partition), timeout=15)
        reader.assign([TopicPartition(topic, partition, starts[partition]) for partition in starts])
        pending = {partition for partition in starts if starts[partition] < ends[partition]}
        deadline = time.monotonic() + float(os.getenv("CHECKPOINT_RESTORE_TIMEOUT_SECONDS", "120"))
        while pending:
            if time.monotonic() > deadline:
                raise RuntimeError("Checkpoint restoration timed out; input consumption not started")
            message = reader.poll(1)
            if message is None:
                continue
            if message.error():
                if message.error().code() == KafkaError._PARTITION_EOF and message.offset() >= ends[message.partition()]:
                    pending.discard(message.partition())
                    continue
                raise RuntimeError(str(message.error()))
            partition = message.partition()
            if partition not in pending:
                continue
            if message.offset() < ends[partition]:
                telemetry = json.loads(message.value().decode())
                if isinstance(telemetry, dict) and isinstance(telemetry.get("_checkpoint"), dict) and telemetry.get("rule_version") == RULE_VERSION:
                    vid = str(telemetry["vehicle_id"])
                    if vid not in latest or event_seconds(telemetry["timestamp"]) > event_seconds(latest[vid]["timestamp"]):
                        latest[vid] = telemetry
            if message.offset() + 1 >= ends[partition]:
                pending.discard(partition)
        restored = sum(engine.restore_checkpoint(telemetry) for telemetry in latest.values())
        print(f"[processor] Restored {restored} retained vehicle checkpoints")
    finally:
        reader.close()


def main():
    load_dotenv()
    prefix = os.getenv("TEAM_PREFIX", "git-configure_")
    config = {
        "bootstrap.servers": os.getenv("KAFKA_BOOTSTRAP_SERVERS", "20.219.168.118:9093"),
        "security.protocol": os.getenv("KAFKA_SECURITY_PROTOCOL", "SASL_PLAINTEXT"),
        "sasl.mechanism": "SCRAM-SHA-512", "sasl.username": os.getenv("KAFKA_USERNAME", "git-configure"),
        "sasl.password": os.environ["KAFKA_PASSWORD"],
    }
    consumer = Consumer({**config, "group.id": f"{prefix}processor", "auto.offset.reset": "latest", "enable.auto.commit": False})
    consumer.subscribe([f"{prefix}cold-chain.{suffix}" for suffix in ("temperature", "doors", "gps")])
    producer = Producer(config)
    engine = Engine(os.getenv("PROCESSOR_STATE_DB", "coldchain_processor.sqlite3"))
    restore_checkpoints(engine, config, prefix)
    running = True

    def stop(*_):
        nonlocal running
        running = False

    def deliver_pending():
        for event_id, outputs in engine.pending():
            errors = []
            for kind, suffix in (("telemetry", "telemetry"), ("alert", "alerts"), ("evidence", "compliance")):
                payload = outputs[kind]
                if payload:
                    producer.produce(
                        f"{prefix}cold-chain.{suffix}", key=payload["vehicle_id"].encode(),
                        value=json.dumps(payload).encode(),
                        on_delivery=lambda err, _: errors.append(err) if err else None,
                    )
            if producer.flush(30) or errors:
                raise RuntimeError(f"Kafka delivery failed: {errors}")
            engine.acknowledge(event_id)

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)
    try:
        deliver_pending()
        print("[processor] Shared event-time rules started")
        while running:
            message = consumer.poll(1.0)
            if message is None:
                continue
            if message.error():
                print(f"[processor] Kafka error: {message.error()}")
                continue
            try:
                raw = json.loads(message.value().decode())
                kind = message.topic().rsplit(".", 1)[-1]
                if kind == "temperature":
                    engine.process(raw)
                else:
                    vid = str(raw.get("vehicle_id", raw.get("vehicleId", ""))).strip()
                    if not vid:
                        raise ValueError("Missing vehicle ID")
                    if kind == "doors":
                        door = raw.get("door_state")
                        door = "closed" if door == "close" else door
                        if door not in ("open", "closed"):
                            raise ValueError("Invalid door state")
                        engine.update_sensor(vid, raw.get("timestamp"), "door_state", door)
                    else:
                        loc = raw.get("location") or {}
                        lat, lon = raw.get("latitude", loc.get("lat")), raw.get("longitude", loc.get("lon"))
                        if lat is None or lon is None or not (-90 <= float(lat) <= 90 and -180 <= float(lon) <= 180):
                            raise ValueError("Invalid GPS coordinates")
                        engine.update_sensor(vid, raw.get("timestamp"), "gps", [float(lat), float(lon)])
            except (ValueError, UnicodeDecodeError, TypeError) as exc:
                print(f"[processor] Rejected input at offset {message.offset()}: {exc}")
            deliver_pending()
            consumer.commit(message=message, asynchronous=False)
    finally:
        producer.flush(30)
        consumer.close()
        engine.close()


if __name__ == "__main__":
    main()
