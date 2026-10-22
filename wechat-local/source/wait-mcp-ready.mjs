// systemd dependents must wait for the HTTP listener, not just the Node process.
import { setTimeout as delay } from 'node:timers/promises';
const deadline=Date.now()+20000;
while(Date.now()<deadline) {
  try {
    const response=await fetch('http://127.0.0.1:4321/healthz',{signal:AbortSignal.timeout(1000)});
    if(response.ok) process.exit(0);
  } catch(error) {
    if(!['ECONNREFUSED','TimeoutError'].includes(error.cause?.code ?? error.name)) throw error;
  }
  await delay(200);
}
throw new Error('WeChat MCP did not become ready within 20 seconds');
