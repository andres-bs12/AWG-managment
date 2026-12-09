FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# deploy/deploy.sh passes the commit: the build context has no .git to read it from.
ARG APP_VERSION=dev
ARG APP_DATE=
ENV APP_VERSION=$APP_VERSION APP_DATE=$APP_DATE
ENV VITE_DATA_SOURCE=http
ENV VITE_API_BASE_URL=""
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/ /usr/share/nginx/html/
EXPOSE 80
