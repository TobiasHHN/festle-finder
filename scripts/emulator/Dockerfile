# AWS Emulator, pinned version (feature 017).
# Both SHA-256 values were taken from packages whose detached GPG signature was verified
# against key 98BC F336 A3BE 53B7 34E9 67C5 2E5B F49B D940 F624 (https://downloads.aws.com/keys/gpg/current.asc).
# Upgrade: change EMULATOR_VERSION and both hashes, then re-run all checks.
FROM public.ecr.aws/amazonlinux/amazonlinux:2023-minimal

ARG TARGETARCH
ARG EMULATOR_VERSION=1.0.1289
ARG EMULATOR_SHA256_AMD64=6ccd4dc3cd312607caa897bd9640079ceb10875f3bacada39587b0a541dabb3f
ARG EMULATOR_SHA256_ARM64=64c86536218b544bde87b43067d8071de82a3593d1c91b8c3bb475dae5f95052

# Fetch, verify and install in one layer so the rpm does not stay in the image.
RUN set -eu; \
    case "${TARGETARCH:-amd64}" in \
      amd64) arch=x86_64;  sha="${EMULATOR_SHA256_AMD64}" ;; \
      arm64) arch=aarch64; sha="${EMULATOR_SHA256_ARM64}" ;; \
      *) echo "unsupported architecture: ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    rpm_file="/tmp/aws-emulator.rpm"; \
    curl -fsSL -o "${rpm_file}" "https://downloads.aws.com/aws-emulator/packages/aws-emulator/LTS/aws-emulator-${EMULATOR_VERSION}-1-${arch}.rpm"; \
    echo "${sha}  ${rpm_file}" | sha256sum -c -; \
    rpm -i "${rpm_file}"; \
    rm -f "${rpm_file}"; \
    mkdir -p /home/emulator; \
    chown 1000 /home/emulator

USER 1000
ENV HOME=/home/emulator \
    EMULATOR_BIND_ADDRESS=0.0.0.0 \
    EMULATOR_TELEMETRY=off
ENTRYPOINT ["aws-emulator"]
