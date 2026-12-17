FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json angular.json tsconfig*.json ./
RUN npm ci --no-audit --no-fund
COPY src ./src
RUN npx ng build --configuration local

FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/booking-platform-web/browser /usr/share/nginx/html
EXPOSE 80
