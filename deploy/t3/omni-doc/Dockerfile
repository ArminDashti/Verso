FROM public.ecr.aws/docker/library/python:3.12-slim
WORKDIR /app
COPY requirements.txt test_convert.py convert.py store.py logs.py test_logs.py ./
RUN pip install --no-cache-dir -r requirements.txt \
    && python -m unittest test_convert.py test_logs.py \
    && mkdir -p /data && chmod 777 /data
COPY server.py index.html ./
EXPOSE 8095
USER nobody
CMD ["python", "-u", "server.py"]
