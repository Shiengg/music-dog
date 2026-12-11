import { unpackLounge } from './unpackLounge';

self.onmessage = async (event: MessageEvent<string>) => {
  try {
    const { asset, buffers } = await unpackLounge(event.data);
    self.postMessage({ asset }, { transfer: buffers });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
