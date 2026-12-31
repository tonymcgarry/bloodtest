# bloodtest with Blood and a browser, for CI and for machines Blood does not run on (Windows, Intel Macs).
#
#   docker build -t bloodtest .
#   docker run --rm -v "$PWD/tests:/tests" --network host bloodtest run /tests --base-url http://127.0.0.1:3000
#
# The image runs as an ordinary user, so Chromium keeps its sandbox when the container is allowed one
# (--security-opt seccomp=unconfined, or --cap-add SYS_ADMIN). Where it is not, as in most CI, the image asks for
# none with BLOODTEST_NO_SANDBOX=1: point such a run only at sites you trust, or set it to 0 and allow the sandbox.
FROM debian:trixie-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl clang lld chromium fonts-liberation fonts-noto-color-emoji git xz-utils \
 && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --shell /bin/bash tester
USER tester
WORKDIR /home/tester/src

# The compiler first: it changes less often than bloodtest, so its layer is kept.
COPY --chown=tester workspace.blood package.lock install-blood.sh ./
COPY --chown=tester bloodtest/package.blood bloodtest/package.blood
COPY --chown=tester suites/package.blood suites/package.blood
COPY --chown=tester command/package.blood command/package.blood
RUN ./install-blood.sh

COPY --chown=tester . .
RUN ./install.sh --prefix /home/tester/.bloodtest

ENV PATH="/home/tester/.bloodtest/bin:/home/tester/.blood/bin:${PATH}" \
    CHROME=/usr/bin/chromium \
    BLOODTEST_NO_SANDBOX=1

# Compile a suite once, so the first run in a container does not wait for the library.
RUN mkdir -p /tmp/warm && cd /tmp/warm && bloodtest init tests && bloodtest list tests

WORKDIR /tests
ENTRYPOINT ["bloodtest"]
CMD ["run", "."]
