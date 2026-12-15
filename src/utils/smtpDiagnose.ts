import net from "net";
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
  add(host, 587);
  return Promise.all(Array.from(targets.values()).map(([h, p]) => tryConnect(h, p)));
};
