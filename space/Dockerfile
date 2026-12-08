# The Mimi server behind "record your own voice" (Hugging Face Docker Space, CPU basic is enough)
FROM python:3.12-slim
RUN useradd -m -u 1000 user
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir numpy scipy scikit-learn huggingface_hub safetensors einops sentencepiece pyyaml rich tqdm \
 && pip install --no-cache-dir --no-deps moshi==0.2.11 \
 && pip install --no-cache-dir pocket-tts==4.0.1
USER user
ENV HOME=/home/user HF_HOME=/home/user/.cache/huggingface
WORKDIR /home/user/app
COPY --chown=user mimi_core.py voice.py app.py data.json ./
RUN python -c "import mimi_core as M; M.mimi()"
# Pocket TTS (with voice cloning, a gated model) loads at start-up with the Space secret HF_TOKEN
EXPOSE 7860
CMD ["python", "app.py"]
