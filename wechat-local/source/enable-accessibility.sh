#!/bin/sh
# Run inside the trial desktop container as root, never on the host.
set -eu
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y --no-install-recommends at-spi2-core gir1.2-atspi-2.0
