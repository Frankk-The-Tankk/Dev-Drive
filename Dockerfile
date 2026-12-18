FROM node:22-slim
ENV NODE_ENV=production DATA_DIR=/data PORT=8080
WORKDIR /app
COPY --chown=node:node package.json server.js ./
COPY --chown=node:node public ./public
# /data must be writable by the unprivileged "node" user (uid 1000). Mount a persistent volume here.
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Run node directly (not via npm) so SIGTERM reaches the app and it shuts down cleanly.
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
