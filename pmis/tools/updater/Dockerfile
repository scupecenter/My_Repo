# On-prem pull updater host service (items 118-123): pull-only, no inbound port.
FROM node:24-alpine
WORKDIR /opt/sham/updater
COPY updater.mjs ./
COPY updater.config.example.json ./
# The config (signing public key, feed URL, report token) is mounted by the
# customer admin at /opt/sham/updater/updater.config.json; mode stays off
# until they switch it on. No EXPOSE: nothing inbound is opened.
ENV UPDATER_CONFIG=/opt/sham/updater/updater.config.json
USER 1000
HEALTHCHECK --interval=60s --timeout=10s --start-period=20s --retries=3 \
  CMD ["node", "updater.mjs", "status"]
ENTRYPOINT ["node", "updater.mjs"]
CMD ["status"]
