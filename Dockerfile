FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY partiu ./partiu
ENV PARTIU_DADOS=/dados PARTIU_BANCO=/estado/partiu.db PARTIU_CACHE=/estado/cache
EXPOSE 8000
CMD ["uvicorn", "partiu.servidor:app", "--host", "0.0.0.0", "--port", "8000"]
