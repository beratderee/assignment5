# Berat Dere - 2023502168
# Bonus 17: the Tasks API in a container. The database, the uploads and the KV cache
# live in /data, which is a Docker volume, so they survive a restart.
FROM denoland/deno:2.6.3
WORKDIR /app

# 1) Dependencies first: these layers are only rebuilt when deno.json or deno.lock
#    changes, so a code change does not download the npm packages again.
COPY deno.json deno.lock* ./
COPY src/deps_cache.ts ./src/deps_cache.ts
RUN deno cache src/deps_cache.ts

# 2) Then the code and the migration files (migrate() reads ./drizzle at start).
COPY src ./src
COPY drizzle ./drizzle
RUN deno cache src/main.ts

# 3) Run as the non-root "deno" user that the image already has. It may only write /data.
RUN mkdir /data && chown deno:deno /data
USER deno
ENV DATABASE_URL=file:/data/tasks.db \
    UPLOAD_DIR=/data/uploads \
    KV_PATH=/data/kv.sqlite3 \
    PORT=8000
VOLUME /data
EXPOSE 8000

# --allow-net   listen on port 8000 (and nothing else is needed from the network)
# --allow-env   read PORT, DATABASE_URL, JWT_SECRET ... in src/config.ts
# --allow-read  read ./drizzle, the database and the uploaded files
# --allow-write write the database, the uploads and the KV file in /data
# --allow-ffi   the libSQL client loads a native library to talk to SQLite
# --allow-sys   the libSQL client asks the OS which platform it runs on
# --cached-only use only the packages cached in the image: no download at start
# The unstable KV and cron APIs are switched on by "unstable" in deno.json.
CMD ["run", "--cached-only", "--allow-net", "--allow-env", "--allow-read", "--allow-write", "--allow-ffi", "--allow-sys", "src/main.ts"]
