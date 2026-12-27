import net from 'node:net';
import { once } from 'node:events';

// A stand-in for the network between the app and MongoDB, which can be cut, frozen or slow.
export async function cable(t: { after(fn: () => void): void }, target: string) {
  const { hostname, port } = new URL(target);
  const ends = new Set<net.Socket>();
  let state = 'on';
  const middle = net.createServer((a) => {
    if (state === 'cut') return a.destroy();
    const b = net.connect(Number(port || 27017), hostname);
    for (const [from, to] of [[a, b], [b, a]] as const) {
      ends.add(from);
      from.on('error', () => {});
      from.on('close', () => { ends.delete(from); to.destroy(); });
      from.on('data', (chunk) => {
        if (state === 'on') to.write(chunk);
        if (state === 'slow') setTimeout(() => to.write(chunk), 150);
      });
    }
  });
  middle.listen(0, '127.0.0.1');
  await once(middle, 'listening');
  t.after(() => { middle.close(); for (const end of ends) end.destroy(); });
  const url = new URL(target);
  url.port = String((middle.address() as net.AddressInfo).port);
  return {
    url: url.href,
    set(next: 'on' | 'cut' | 'frozen' | 'slow') {
      state = next;
      if (next === 'cut') for (const end of ends) end.destroy();
    },
  };
}
