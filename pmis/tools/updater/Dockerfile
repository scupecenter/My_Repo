FROM node:24-alpine
RUN apk add --no-cache postgresql16-client
WORKDIR /opt/sham/current
COPY updater.mjs /opt/sham/updater/updater.mjs
ENV UPDATER_ROOT=/opt/sham/updater-state UPDATER_HOST=0.0.0.0 UPDATER_PORT=8791
EXPOSE 8791
HEALTHCHECK CMD wget -qO- http://127.0.0.1:8791/health || exit 1
CMD ["node", "/opt/sham/updater/updater.mjs", "serve"]
