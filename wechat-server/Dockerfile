FROM ghcr.io/nickrunning/wechat-selkies@sha256:aefb35f900b3c821ae38830e88053d19a860e5be6960e25e2999de28d8e35d15
USER root
RUN apt-get update -qq \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
       at-spi2-core=2.52.0-1build1 gir1.2-atspi-2.0=2.52.0-1build1 \
    && rm -rf /var/lib/apt/lists/*
COPY filehelper-runtime.py /opt/attention-filehelper/filehelper-runtime.py
