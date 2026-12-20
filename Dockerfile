# האפליקציה + שרת הסנכרון (Coolify / כל שרת Docker). בלי תלויות חיצוניות: רק Node.
FROM node:24-alpine

ENV NODE_ENV=production \
    PORT=80 \
    DATA_DIR=/data \
    STATIC_DIR=/app/public

WORKDIR /app
COPY server ./server
COPY index.html manifest.webmanifest sw.js ./public/
COPY css ./public/css
COPY js ./public/js
COPY icons ./public/icons

# כל בנייה מקבלת מספר גרסה חדש ל-Service Worker, כדי שהטאבלטים יקבלו את העדכון אוטומטית.
RUN sed -i "s/const VERSION = '[^']*'/const VERSION = 'build-$(date +%Y%m%d%H%M%S)'/" /app/public/sw.js \
 && grep -q "const VERSION = 'build-" /app/public/sw.js \
 && mkdir -p /data

# הנתונים נשמרים ב-/data. ב-Coolify חובה להגדיר עבורה Persistent Storage, אחרת הם יימחקו בכל פריסה.
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1/api/health || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server/server.mjs"]
