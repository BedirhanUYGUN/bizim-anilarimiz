# Bizim Anilarimiz API
#
# Tek asamali build yeterli: bagimliliklar tekerlek (wheel) olarak gelir,
# derleyici gerekmez (psycopg[binary], bcrypt ikili tekerlekler).
FROM python:3.12-slim

# Python davranisi: .pyc yazma, cikti tamponlama (loglar aninda gorunsun).
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    TZ=UTC

WORKDIR /app

# Once bagimlilik tanimi kopyalanir: kod degistiginde katman yeniden kullanilir.
COPY pyproject.toml README.md ./
COPY app ./app
COPY db ./db
COPY scripts ./scripts

RUN pip install --upgrade pip \
    && pip install .

# Uygulama root olarak calismaz.
RUN useradd --system --create-home --uid 10001 appuser \
    && mkdir -p /data/storage \
    && chown -R appuser:appuser /app /data
USER appuser

EXPOSE 8000

# Saglik kontrolu compose tarafinda tanimli; imaj icinde curl/wget yok.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
