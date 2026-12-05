server {
  listen @@HTTP_PORT@@;
  server_name @@SERVER_NAME@@;
  location /.well-known/acme-challenge/ { root @@ACME_ROOT@@; }
}
