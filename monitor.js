#!/usr/bin/env node

/**
 * Auto-Wakeup Monitor Script
 * 
 * This script monitors the auto-wakeup functionality of your Shiprocket backend.
 * It can be run independently to test if the server is responding to pings.
 */

const fetch = require('node-fetch');

// Configuration
const CONFIG = {
  baseUrl: process.env.MONITOR_URL || 'http://localhost:3001',
  interval: parseInt(process.env.MONITOR_INTERVAL) || 30000, // 30 seconds
  endpoints: [
    '/health',
    '/test',
    '/system-status'
  ],
  logFile: process.env.MONITOR_LOG_FILE || null
};

// Colors for console output
const colors = {
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  reset: '\x1b[0m',
  bold: '\x1b[1m'
};

let isRunning = false;
let stats = {
  totalPings: 0,
  successfulPings: 0,
  failedPings: 0,
  startTime: new Date(),
  lastPing: null
};

function log(message, color = 'reset') {
  const timestamp = new Date().toISOString();
  const coloredMessage = `${colors[color]}${message}${colors.reset}`;
  console.log(`[${timestamp}] ${coloredMessage}`);
  
  // Write to log file if configured
  if (CONFIG.logFile) {
    const fs = require('fs');
    const logEntry = `[${timestamp}] ${message}\n`;
    fs.appendFileSync(CONFIG.logFile, logEntry);
  }
}

function printStats() {
  const uptime = Date.now() - stats.startTime.getTime();
  const uptimeMinutes = Math.floor(uptime / 60000);
  const successRate = stats.totalPings > 0 ? ((stats.successfulPings / stats.totalPings) * 100).toFixed(2) : 0;
  
  log(`\n${colors.bold}📊 MONITORING STATISTICS${colors.reset}`, 'blue');
  log(`Uptime: ${uptimeMinutes} minutes`, 'blue');
  log(`Total pings: ${stats.totalPings}`, 'blue');
  log(`Successful: ${stats.successfulPings}`, 'green');
  log(`Failed: ${stats.failedPings}`, 'red');
  log(`Success rate: ${successRate}%`, 'blue');
  log(`Last ping: ${stats.lastPing || 'Never'}`, 'blue');
  log('', 'reset');
}

async function pingEndpoint(endpoint) {
  try {
    const url = `${CONFIG.baseUrl}${endpoint}`;
    const startTime = Date.now();
    
    const response = await fetch(url, {
      method: 'GET',
      timeout: 10000 // 10 second timeout
    });
    
    const responseTime = Date.now() - startTime;
    
    if (response.ok) {
      const data = await response.json();
      log(`✅ ${endpoint} - ${response.status} (${responseTime}ms)`, 'green');
      
      // Log auto-wakeup info if available
      if (data.autoWakeup) {
        log(`   Auto-wakeup: ${data.autoWakeup.enabled ? 'enabled' : 'disabled'}`, 'blue');
        log(`   Last ping: ${data.autoWakeup.lastPing || 'Never'}`, 'blue');
      }
      
      return true;
    } else {
      log(`⚠️ ${endpoint} - ${response.status} (${responseTime}ms)`, 'yellow');
      return false;
    }
  } catch (error) {
    log(`❌ ${endpoint} - ${error.message}`, 'red');
    return false;
  }
}

async function performMonitoring() {
  if (!isRunning) return;
  
  log(`\n${colors.bold}🔄 STARTING MONITORING CYCLE${colors.reset}`, 'blue');
  
  let cycleSuccess = true;
  
  for (const endpoint of CONFIG.endpoints) {
    const success = await pingEndpoint(endpoint);
    if (!success) {
      cycleSuccess = false;
    }
    
    // Small delay between pings
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  
  stats.totalPings++;
  if (cycleSuccess) {
    stats.successfulPings++;
  } else {
    stats.failedPings++;
  }
  stats.lastPing = new Date().toISOString();
  
  log(`\n${cycleSuccess ? '✅' : '❌'} Cycle ${cycleSuccess ? 'completed successfully' : 'failed'}`, cycleSuccess ? 'green' : 'red');
  
  // Print stats every 10 cycles
  if (stats.totalPings % 10 === 0) {
    printStats();
  }
}

function startMonitoring() {
  if (isRunning) {
    log('Monitoring is already running', 'yellow');
    return;
  }
  
  isRunning = true;
  stats.startTime = new Date();
  
  log(`${colors.bold}🚀 STARTING AUTO-WAKEUP MONITOR${colors.reset}`, 'green');
  log(`Base URL: ${CONFIG.baseUrl}`, 'blue');
  log(`Interval: ${CONFIG.interval / 1000} seconds`, 'blue');
  log(`Endpoints: ${CONFIG.endpoints.join(', ')}`, 'blue');
  log(`Log file: ${CONFIG.logFile || 'console only'}`, 'blue');
  log('', 'reset');
  
  // Initial ping
  performMonitoring();
  
  // Set up interval
  const interval = setInterval(() => {
    if (!isRunning) {
      clearInterval(interval);
      return;
    }
    performMonitoring();
  }, CONFIG.interval);
  
  // Handle graceful shutdown
  process.on('SIGINT', () => {
    log('\n🛑 Stopping monitor...', 'yellow');
    isRunning = false;
    clearInterval(interval);
    printStats();
    process.exit(0);
  });
  
  process.on('SIGTERM', () => {
    log('\n🛑 Stopping monitor...', 'yellow');
    isRunning = false;
    clearInterval(interval);
    printStats();
    process.exit(0);
  });
}

// Command line interface
function showHelp() {
  console.log(`
${colors.bold}Auto-Wakeup Monitor${colors.reset}

Usage: node monitor.js [options]

Options:
  --url <url>           Base URL to monitor (default: http://localhost:3001)
  --interval <ms>       Ping interval in milliseconds (default: 30000)
  --log-file <file>     Log file path (optional)
  --help                Show this help

Environment Variables:
  MONITOR_URL           Base URL to monitor
  MONITOR_INTERVAL      Ping interval in milliseconds
  MONITOR_LOG_FILE      Log file path

Examples:
  node monitor.js
  node monitor.js --url https://your-app.onrender.com
  node monitor.js --interval 60000 --log-file monitor.log
  MONITOR_URL=https://your-app.com node monitor.js
`);
}

// Parse command line arguments
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  switch (args[i]) {
    case '--url':
      CONFIG.baseUrl = args[++i];
      break;
    case '--interval':
      CONFIG.interval = parseInt(args[++i]);
      break;
    case '--log-file':
      CONFIG.logFile = args[++i];
      break;
    case '--help':
      showHelp();
      process.exit(0);
      break;
  }
}

// Start monitoring
startMonitoring(); 