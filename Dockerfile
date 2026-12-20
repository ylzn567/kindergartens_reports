# אירוח סטטי של האפליקציה (Coolify / כל שרת Docker).
FROM nginx:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html manifest.webmanifest sw.js /usr/share/nginx/html/
COPY css /usr/share/nginx/html/css
COPY js /usr/share/nginx/html/js
COPY icons /usr/share/nginx/html/icons

# כל בנייה מקבלת מספר גרסה חדש ל-Service Worker, כדי שהטאבלטים יקבלו את העדכון אוטומטית.
RUN sed -i "s/const VERSION = '[^']*'/const VERSION = 'build-$(date +%Y%m%d%H%M%S)'/" /usr/share/nginx/html/sw.js \
 && grep -q "const VERSION = 'build-" /usr/share/nginx/html/sw.js

EXPOSE 80
