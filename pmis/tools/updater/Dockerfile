# On-prem pull updater host service (items 118-123): pull-only, no inbound port.
FROM node:24-alpine
WORKDIR /opt/sham/updater
COPY updater.mjs ./
COPY updater.config.example.json ./
# The config (signing public key, feed URL, report token) is mounted by the
# customer admin at /opt/sham/updater/updater.config.json; mode stays off
# until they switch it on. No EXPOSE: nothing inbound is opened.
ENV UPDATER_CONFIG=/opt/sham/updater/updater.config.json
ENTRYPOINT ["node", "updater.mjs"]
CMD ["status"]
