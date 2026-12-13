# syntax=docker/dockerfile:1
# Vaalglass PoB2 engine. Build context: engine/. Local and CI reference only.
#   docker build -t vaalglass-engine engine
#   docker build --target report --output type=local,dest=engine/reports engine
# Candidate upstream revision: --build-arg POB_COMMIT=<sha> (defaults to upstream.json).

# node:24-alpine multi-arch index, pinned 2026-12-13.
ARG BASE=node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4

FROM ${BASE} AS toolchain
RUN apk add --no-cache build-base git
WORKDIR /build
COPY upstream.json scripts/fetch.sh ./
RUN sh fetch.sh luajit "$(node -p "require('./upstream.json').luajit.repository")" "$(node -p "require('./upstream.json').luajit.commit")" \
	&& make -C luajit -j"$(nproc)" PREFIX=/opt/luajit \
	&& make -C luajit install PREFIX=/opt/luajit \
	&& ln -sf "$(ls /opt/luajit/bin/luajit-* | head -n 1)" /opt/luajit/bin/luajit \
	&& cp luajit/COPYRIGHT /opt/luajit/COPYRIGHT \
	&& sh fetch.sh luautf8 "$(node -p "require('./upstream.json').luautf8.repository")" "$(node -p "require('./upstream.json').luautf8.commit")" \
	&& mkdir -p /opt/vaalglass/lib \
	&& gcc -O2 -fPIC -shared -I/opt/luajit/include/luajit-2.1 luautf8/lutf8lib.c -o /opt/vaalglass/lib/lua-utf8.so \
	&& cp luautf8/LICENSE /opt/vaalglass/lib/lua-utf8.LICENSE
ENV PATH=/opt/luajit/bin:$PATH LUAJIT=/opt/luajit/bin/luajit LUA_CPATH=/opt/vaalglass/lib/?.so

FROM toolchain AS source
ARG POB_COMMIT
RUN sh fetch.sh pob "$(node -p "require('./upstream.json').repository")" "${POB_COMMIT:-$(node -p "require('./upstream.json').commit")}"

FROM source AS patches
COPY patches patches
COPY fixtures fixtures
COPY scripts scripts

# A patch that conflicts or is already upstream stops this stage, so no image ships with it.
FROM patches AS engine
ARG POB_COMMIT
RUN node scripts/prepare.ts pob /opt/vaalglass/engine --commit="${POB_COMMIT:-$(node -p "require('./upstream.json').commit")}"

# Patch evaluation and regression report for a candidate: /report/report.json, baseline.json, status and log.txt.
FROM patches AS evaluate
ARG POB_COMMIT
COPY bridge bridge
RUN mkdir /report && node scripts/evaluate.ts pob /tmp/evaluate --out=/report --commit="${POB_COMMIT:-$(node -p "require('./upstream.json').commit")}" 2>/report/log.txt; \
	echo $? > /report/status

FROM scratch AS report
COPY --from=evaluate /report /

FROM ${BASE}
COPY --from=toolchain /opt/luajit /opt/luajit
COPY --from=toolchain /opt/vaalglass/lib /opt/vaalglass/lib
COPY --from=engine /opt/vaalglass/engine /opt/vaalglass/engine
COPY bridge /opt/vaalglass/bridge
COPY NOTICE.md /opt/vaalglass/NOTICE.md
ENV NODE_ENV=production PORT=8080 LUAJIT=/opt/luajit/bin/luajit LUA_CPATH=/opt/vaalglass/lib/?.so ENGINE_DIR=/opt/vaalglass/engine
# Engine files stay root-owned and read-only. Jobs run as the unprivileged node user.
USER node
EXPOSE 8080
CMD ["node", "/opt/vaalglass/bridge/server.ts"]
