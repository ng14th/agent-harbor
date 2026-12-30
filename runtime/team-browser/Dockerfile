FROM mcr.microsoft.com/playwright:v1.66.0-noble
WORKDIR /opt/harbor-browser
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund playwright-core@1.66.0
COPY actions.mjs service.mjs egress.mjs frame-stream.mjs ./
USER pwuser
