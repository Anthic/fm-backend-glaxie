import net from "net";
import os from "os";
import config from "../config";

export interface ISmtpCheck {
  target: string;
  ok: boolean;
  /** Short reason when it failed (ECONNREFUSED, ETIMEDOUT...). */
  error?: string;
}

const tryConnect = (host: string, port: number, timeoutMs = 5000): Promise<ISmtpCheck> =>
  new Promise((resolve) => {
    const target = `${host}:${port}`;
    const socket = net.connect({ host, port });
    const done = (result: Omit<ISmtpCheck, "target">) => {
      socket.destroy();
      resolve({ target, ...result });
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done({ ok: true }));
    socket.once("timeout", () => done({ ok: false, error: "ETIMEDOUT" }));
    socket.once("error", (e: NodeJS.ErrnoException) => done({ ok: false, error: e.code || e.message }));
  });

/**
 * Tries to open a plain TCP connection (nothing is sent) to the mail server in the ways the shop
 * could reach it, from this very machine. It shows which route the server allows. No passwords involved.
 */
export const diagnoseSmtp = async (): Promise<ISmtpCheck[]> => {
  const host = (config.emailSender.smtp_host || "").trim();
  const connectHost = (config.emailSender.smtp_connect_host || "").trim();
  const port = config.emailSender.smtp_port;
  if (!host) return [{ target: "SMTP_HOST is not set (Gmail mode)", ok: false, error: "not configured" }];

  const targets = new Map<string, [string, number]>();
  const add = (h: string, p: number) => targets.set(`${h}:${p}`, [h, p]);
  add(host, port);
  if (connectHost) add(connectHost, port);
  add("127.0.0.1", 465);
  add("127.0.0.1", 587);
  add("127.0.0.1", 25);
  add("::1", 465);
  add("::1", 587);
  add(host, 587);
  add(host, 25);
  // cPanel Web Apps run in a container; the host mail server is reachable at this name from inside it.
  add("host.containers.internal", 465);
  add("host.containers.internal", 587);
  // This machine's own addresses (behind NAT the mail server may listen on the inside address only).
  const own = Object.values(os.networkInterfaces())
    .flat()
    .filter((i): i is os.NetworkInterfaceInfo => !!i && !i.internal && i.family === "IPv4")
    .map((i) => i.address);
  for (const ip of own) for (const p of [465, 587, 25]) add(ip, p);
  // Proves the server can reach the internet on a mail port at all.
  add("smtp.gmail.com", 465);
  return Promise.all(Array.from(targets.values()).map(([h, p]) => tryConnect(h, p)));
};
