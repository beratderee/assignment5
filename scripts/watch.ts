// Berat Dere - 2023502168
// Bonus 13: a tiny client that does what a browser tab does: log in, open the
// WebSocket, and print every live update for this user.
//   deno task watch <email> <password>     (the API must be running)
const [email, password] = Deno.args;
const base = Deno.env.get("API") ?? "http://localhost:8000";
if (!email || !password) {
  console.error("usage: deno task watch <email> <password>");
  Deno.exit(1);
}

const login = await fetch(`${base}/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, password }),
});
if (!login.ok) {
  console.error(`login failed: ${login.status} ${await login.text()}`);
  Deno.exit(1);
}
const { token } = await login.json();

const ws = new WebSocket(`${base.replace(/^http/, "ws")}/ws?token=${token}`);
ws.onopen = () => console.log(`connected as ${email}, waiting for changes...`);
ws.onmessage = (e) => {
  const { type, task } = JSON.parse(e.data);
  console.log(
    `${new Date().toISOString()} ${type}: #${task.id} "${task.title}" (${task.status})`,
  );
};
ws.onclose = () => console.log("closed");
