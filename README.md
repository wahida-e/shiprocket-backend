# Shiprocket Backend with Auto-Wakeup

A Node.js backend application for Shiprocket integration with enhanced auto-wakeup functionality to keep the server active.

## Features

- **Shiprocket Integration**: Create and manage shipments
- **Razorpay Payment Processing**: Handle payments with manual capture
- **Auto-Wakeup System**: Keeps the server active to prevent sleep
- **Health Monitoring**: Comprehensive health checks and system status
- **Rate Limiting**: Prevents abuse with configurable rate limits

## Auto-Wakeup Configuration

The application includes an enhanced auto-wakeup system that prevents the server from going to sleep by periodically pinging endpoints.

### Environment Variables

Add these to your `.env` file:

```env
# Auto-Wakeup Configuration
AUTO_WAKEUP_ENABLED=true                    # Set to 'false' to disable
AUTO_WAKEUP_INTERVAL=600000                # Interval in milliseconds (10 minutes default)
AUTO_WAKEUP_URLS=https://your-app.com      # External URLs to ping (comma-separated)
```

### Auto-Wakeup Features

1. **Internal Pinging**: Automatically pings internal endpoints:
   - `/health` - Health check endpoint
   - `/test` - Test endpoint
   - `/system-status` - System status endpoint

2. **External Pinging**: Can ping external URLs if configured

3. **Retry Logic**: Implements retry attempts with configurable delays

4. **Graceful Shutdown**: Properly handles server shutdown signals

5. **Monitoring**: Logs all auto-wakeup activities with timestamps

### Configuration Options

| Variable | Default | Description |
|----------|---------|-------------|
| `AUTO_WAKEUP_ENABLED` | `true` | Enable/disable auto-wakeup |
| `AUTO_WAKEUP_INTERVAL` | `600000` | Ping interval in milliseconds |
| `AUTO_WAKEUP_URLS` | `[]` | External URLs to ping |

### Health Check Endpoint

Visit `/health` to see auto-wakeup status:

```json
{
  "status": "healthy",
  "timestamp": "2024-01-01T12:00:00.000Z",
  "uptime": 3600,
  "memory": {
    "rss": 123456,
    "heapTotal": 98765,
    "heapUsed": 54321
  },
  "autoWakeup": {
    "enabled": true,
    "interval": 600000,
    "lastPing": "2024-01-01T11:50:00.000Z"
  }
}
```

## API Endpoints

### Health & Monitoring
- `GET /health` - Health check with auto-wakeup status
- `GET /test` - Simple test endpoint
- `GET /system-status` - Comprehensive system status

### Shiprocket Integration
- `POST /create-shipment` - Create new shipment
- `GET /track-shipment/:shipmentId` - Track shipment
- `GET /order-status/:orderId` - Get order status
- `GET /order-details/:orderId` - Get detailed order info

### Razorpay Integration
- `POST /create-razorpay-order` - Create payment order
- `POST /capture-payment` - Capture payment
- `GET /payment-status/:paymentId` - Get payment status

## Installation

1. Install dependencies:
```bash
npm install
```

2. Create `.env` file with your configuration:
```env
SHIPROCKET_EMAIL=your_email@example.com
SHIPROCKET_PASSWORD=your_password
RAZORPAY_KEY_ID=your_key_id
RAZORPAY_KEY_SECRET=your_key_secret
AUTO_WAKEUP_ENABLED=true
AUTO_WAKEUP_INTERVAL=600000
```

3. Start the server:
```bash
npm start
```

## Development

For development with auto-reload:
```bash
npm run dev
```

## Auto-Wakeup Logs

The server logs auto-wakeup activities with timestamps:

```
=== AUTO WAKEUP PING - 2024-01-01T12:00:00.000Z ===
✅ Internal ping successful: /health
✅ Internal ping successful: /test
✅ Internal ping successful: /system-status
✅ External ping successful: https://your-app.com (attempt 1)
✅ Auto-wakeup completed at 2024-01-01T12:00:00.000Z
```

## Troubleshooting

### Auto-Wakeup Not Working
1. Check if `AUTO_WAKEUP_ENABLED=true` in your `.env`
2. Verify the interval is set correctly
3. Check server logs for auto-wakeup messages
4. Visit `/health` endpoint to see auto-wakeup status

### Server Going to Sleep
1. Ensure auto-wakeup is enabled
2. Check external URLs are accessible
3. Verify network connectivity
4. Consider reducing the interval for more frequent pings

## Deployment

The auto-wakeup system works with various hosting platforms:

- **Render**: Uses `RENDER_EXTERNAL_URL` environment variable
- **Heroku**: Automatically detects Heroku environment
- **Railway**: Compatible with Railway's environment
- **Vercel**: Works with Vercel's serverless functions

## License

ISC 