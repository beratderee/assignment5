#!/usr/bin/env bash
# Berat Dere - 2023502168
# Calls every route once against a running API and prints the command and the real
# output. Start the API first (deno task dev), then in a second terminal:
#   bash scripts/curl_examples.sh | tee curl_output.txt
set -u
BASE="${BASE:-http://localhost:8000}"

# Print a command so it can be copied back into a terminal: quote arguments with
# spaces or JSON in them, and show the token as $TOKEN instead of its value.
show() {
  local out="\$" arg
  for arg in "$@"; do
    arg="${arg//${TOKEN:-__no_token__}/\$TOKEN}"
    if [[ "$arg" =~ ^[A-Za-z0-9_./:=-]+$ ]]; then
      out+=" $arg"
    elif [[ "$arg" == *'$TOKEN'* ]]; then
      out+=" \"$arg\""
    else
      out+=" '$arg'"
    fi
  done
  echo "$out"
}

# Print the command, run it, and print the body plus the HTTP status.
run() {
  show "$@"
  "$@" -s -w '\n# HTTP %{http_code}\n'
  echo
}

echo "## GET /health"
run curl "$BASE/health"

echo "## POST /auth/register"
run curl -X POST "$BASE/auth/register" -H 'content-type: application/json' \
  -d '{"email":"berat@example.com","password":"secret123"}'

echo "## POST /auth/register (same email again -> 409)"
run curl -X POST "$BASE/auth/register" -H 'content-type: application/json' \
  -d '{"email":"berat@example.com","password":"secret123"}'

echo "## POST /auth/register (bad body -> 400)"
run curl -X POST "$BASE/auth/register" -H 'content-type: application/json' \
  -d '{"email":"not-an-email","password":"123"}'

echo "## POST /auth/login (wrong password -> 401)"
run curl -X POST "$BASE/auth/login" -H 'content-type: application/json' \
  -d '{"email":"berat@example.com","password":"wrong"}'

echo "## POST /auth/login"
LOGIN_CMD=(curl -X POST "$BASE/auth/login" -H 'content-type: application/json'
  -d '{"email":"berat@example.com","password":"secret123"}')
show "${LOGIN_CMD[@]}"
LOGIN=$("${LOGIN_CMD[@]}" -s)
echo "$LOGIN"
echo
TOKEN=$(echo "$LOGIN" | sed -E 's/.*"token":"([^"]+)".*/\1/')
echo "\$ TOKEN=$TOKEN   # copied from the answer above"
echo
AUTH="Authorization: Bearer $TOKEN"

echo "## GET /api/tasks (no token -> 401)"
run curl "$BASE/api/tasks"

echo "## POST /api/tasks"
CREATE_CMD=(curl -X POST "$BASE/api/tasks" -H "$AUTH" -H 'content-type: application/json'
  -d '{"title":"Finish Assignment 5","priority":"high","description":"tests and README"}')
show "${CREATE_CMD[@]}"
CREATED=$("${CREATE_CMD[@]}" -s)
echo "$CREATED"
echo
ID=$(echo "$CREATED" | sed -E 's/^\{"id":([0-9]+).*/\1/')

run curl -X POST "$BASE/api/tasks" -H "$AUTH" -H 'content-type: application/json' \
  -d '{"title":"Buy coffee","status":"done"}'

echo "## POST /api/tasks (invalid status -> 400)"
run curl -X POST "$BASE/api/tasks" -H "$AUTH" -H 'content-type: application/json' \
  -d '{"title":"Bad","status":"finished"}'

echo "## GET /api/tasks"
run curl "$BASE/api/tasks" -H "$AUTH"

echo "## GET /api/tasks?page=1&limit=1&status=done"
run curl "$BASE/api/tasks?page=1&limit=1&status=done" -H "$AUTH"

echo "## GET /api/tasks?limit=1000 (-> 400)"
run curl "$BASE/api/tasks?limit=1000" -H "$AUTH"

echo "## GET /api/tasks/$ID"
run curl "$BASE/api/tasks/$ID" -H "$AUTH"

echo "## PUT /api/tasks/$ID"
run curl -X PUT "$BASE/api/tasks/$ID" -H "$AUTH" -H 'content-type: application/json' \
  -d '{"title":"Finish Assignment 5","status":"in-progress","priority":"high"}'

echo "## DELETE /api/tasks/$ID"
run curl -X DELETE "$BASE/api/tasks/$ID" -H "$AUTH"

echo "## GET /api/tasks/$ID (after delete -> 404)"
run curl "$BASE/api/tasks/$ID" -H "$AUTH"
