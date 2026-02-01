import { Worker } from 'worker_threads';
import { WORKER_CONFIG } from './config/index.js';
import * as queue from './services/queue.js';

const WORKER_COUNT = WORKER_CONFIG.COUNT;

console.log(`🫀 Heartbeat Worker Pool Starting...`);
console.log(`Worker count: ${WORKER_COUNT}`);

// Initialize queue with existing monitors
await queue.initializeQueue();

// Start worker threads
const workers: Worker[] = [];

for (let i = 0; i < WORKER_COUNT; i++) {
  const worker = new Worker('./src/services/worker-logic.ts', {
    workerData: { workerId: `worker-${i}` },
  });
  
  worker.on('error', (error) => {
    console.error(`Worker ${i} error:`, error);
  });
  
  worker.on('exit', (code) => {
    if (code !== 0) {
      console.error(`Worker ${i} exited with code ${code}`);
      // Restart worker
      const newWorker = new Worker('./src/services/worker-logic.ts', {
        workerData: { workerId: `worker-${i}-restarted` },
      });
      workers[i] = newWorker;
    }
  });
  
  workers.push(worker);
  console.log(`✅ Worker ${i} started`);
}

console.log(`✅ All ${WORKER_COUNT} workers running`);

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('\n🛑 Shutting down workers...');
  
  for (const worker of workers) {
    await worker.terminate();
  }
  
  console.log('✅ Workers stopped');
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('\n🛑 Shutting down workers...');
  
  for (const worker of workers) {
    await worker.terminate();
  }
  
  console.log('✅ Workers stopped');
  process.exit(0);
});
