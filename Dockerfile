FROM node:22-alpine
WORKDIR /app
# الملفان اللازمان فقط، حتى لا تُنشر ملفات المستودع الأخرى
COPY server.js index.html ./
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s CMD wget -qO- http://127.0.0.1/healthz || exit 1
CMD ["node", "server.js"]
