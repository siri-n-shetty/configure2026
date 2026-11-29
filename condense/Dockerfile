FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1
ENV PYTHONDONTWRITEBYTECODE=1

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir --disable-pip-version-check --timeout 120 --retries 10 https://files.pythonhosted.org/packages/75/68/dcb0db055309f680ab2931a3eeb22d865604b638acf8c914bedf4c1a0c8c/kafka_python-2.0.2-py2.py3-none-any.whl || pip install --no-cache-dir --disable-pip-version-check --timeout 120 --retries 10 -r requirements.txt

COPY context_transform.py .
RUN mkdir -p /app/state

CMD python context_transform.py
