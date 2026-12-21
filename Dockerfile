# استخدم صورة nginx الرسمية
FROM nginx:alpine

# احذف صفحة الترحيب الافتراضية
RUN rm -rf /usr/share/nginx/html/*

# انسخ الصفحة فقط، حتى لا تُنشر ملفات المستودع الأخرى
COPY index.html /usr/share/nginx/html/

# افتح المنفذ 80
EXPOSE 80
