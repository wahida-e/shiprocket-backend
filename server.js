require('dotenv').config({ path: './.env' });
const express = require('express');
const axios = require('axios');
const cors = require('cors');
const Razorpay = require('razorpay');
const fetch = require('node-fetch');
const app = express();

// Rate limiting for order creation
const orderCreationRateLimit = new Map();
const RATE_LIMIT_WINDOW = 60000; // 1 minute
const MAX_REQUESTS_PER_WINDOW = 1; // Only 1 order creation per minute per user

// Middleware
app.use(cors());
app.use(express.json());

// Test endpoint
app.get('/test', (req, res) => {
  res.json({ 
    success: true, 
    message: 'Backend server is running',
    timestamp: new Date().toISOString(),
    razorpay: razorpay ? 'initialized' : 'not initialized'
  });
});

// Test Shiprocket order details
app.get('/test-shiprocket-order/:orderId', async (req, res) => {
  try {
    const { orderId } = req.params;
    console.log('=== TESTING SHIPROCKET ORDER ===');
    console.log('Order ID:', orderId);
    
    const token = await getShiprocketToken();
    console.log('Token obtained successfully');
    
    // Try to get order details
    const response = await axios.get(
      `${SHIPROCKET_BASE_URL}/external/orders/show`,
      { 
        headers: { Authorization: `Bearer ${token}` },
        params: { order_id: orderId }
      }
    );
    
    console.log('Order details response:', JSON.stringify(response.data, null, 2));
    
    res.json({ 
      success: true, 
      data: response.data,
      orderId: orderId
    });
  } catch (err) {
    console.error('Test order error:', err.response?.data || err.message);
    res.status(500).json({ 
      success: false, 
      error: err.response?.data?.message || err.message,
      orderId: req.params.orderId
    });
  }
});

// Debug order ID formats
app.get('/debug-order-id/:orderId', async (req, res) => {
  try {
    const { orderId } = req.params;
    console.log('=== DEBUGGING ORDER ID FORMATS ===');
    console.log('Original Order ID:', orderId);
    
    const token = await getShiprocketToken();
    
    // Test different order ID formats
    const formats = [
      orderId,
      orderId.toString(),
      orderId.replace(/^SR_/, ''),
      orderId.replace(/^SR_/, 'ORDER_'),
      parseInt(orderId) || orderId
    ];
    
    const results = [];
    
    for (const format of formats) {
      try {
        console.log(`Testing format: ${format}`);
        const response = await axios.get(
          `${SHIPROCKET_BASE_URL}/external/orders/show`,
          { 
            headers: { Authorization: `Bearer ${token}` },
            params: { order_id: format }
          }
        );
        
        if (response.data && response.data.data && response.data.data.length > 0) {
          results.push({
            format: format,
            success: true,
            order: response.data.data[0]
          });
        } else {
          results.push({
            format: format,
            success: false,
            error: 'No order found'
          });
        }
      } catch (error) {
        results.push({
          format: format,
          success: false,
          error: error.response?.data?.message || error.message
        });
      }
    }
    
    res.json({
      originalOrderId: orderId,
      testedFormats: results,
      timestamp: new Date().toISOString()
    });
    
  } catch (err) {
    console.error('Debug error:', err);
    res.status(500).json({ 
      success: false, 
      error: err.message,
      timestamp: new Date().toISOString()
    });
  }
});

// Enhanced system status endpoint
app.get('/system-status', async (req, res) => {
  try {
    const status = {
      server: {
        status: 'running',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        memory: process.memoryUsage(),
        version: process.version
      },
      services: {
        razorpay: {
          initialized: razorpay !== null,
          keyId: RAZORPAY_KEY_ID ? 'SET' : 'NOT SET',
          keySecret: RAZORPAY_KEY_SECRET ? 'SET' : 'NOT SET'
        },
        shiprocket: {
          email: SHIPROCKET_EMAIL ? 'SET' : 'NOT SET',
          password: SHIPROCKET_PASSWORD ? 'SET' : 'NOT SET',
          baseUrl: SHIPROCKET_BASE_URL
        }
      },
      rateLimiting: {
        activeRequests: orderCreationRateLimit.size,
        maxRequestsPerWindow: MAX_REQUESTS_PER_WINDOW,
        windowSize: RATE_LIMIT_WINDOW
      }
    };

    // Test Shiprocket connection
    try {
      const token = await getShiprocketToken();
      status.services.shiprocket.connection = 'OK';
      status.services.shiprocket.token = token ? 'VALID' : 'INVALID';
    } catch (error) {
      status.services.shiprocket.connection = 'FAILED';
      status.services.shiprocket.error = error.message;
    }

    // Test Razorpay connection
    if (razorpay) {
      try {
        // Test with a dummy payment ID
        await razorpay.payments.fetch('pay_test123');
      } catch (error) {
        if (error.statusCode === 404) {
          status.services.razorpay.connection = 'OK';
        } else {
          status.services.razorpay.connection = 'FAILED';
          status.services.razorpay.error = error.message;
        }
      }
    } else {
      status.services.razorpay.connection = 'NOT_INITIALIZED';
    }

    res.json({
      success: true,
      data: status,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

// Rate limiting middleware
const checkRateLimit = (req, res, next) => {
  const userIdentifier = req.body.billing_email || req.body.order_id || 'anonymous';
  const now = Date.now();
  
  if (!orderCreationRateLimit.has(userIdentifier)) {
    orderCreationRateLimit.set(userIdentifier, []);
  }
  
  const userRequests = orderCreationRateLimit.get(userIdentifier);
  
  // Remove old requests outside the window
  const validRequests = userRequests.filter(timestamp => now - timestamp < RATE_LIMIT_WINDOW);
  
  if (validRequests.length >= MAX_REQUESTS_PER_WINDOW) {
    return res.status(429).json({
      success: false,
      error: 'Rate limit exceeded. Please wait before creating another order.',
      retryAfter: Math.ceil((RATE_LIMIT_WINDOW - (now - validRequests[0])) / 1000)
    });
  }
  
  // Add current request
  validRequests.push(now);
  orderCreationRateLimit.set(userIdentifier, validRequests);
  
  next();
};

// Clean up old rate limit entries periodically
setInterval(() => {
  const now = Date.now();
  for (const [key, timestamps] of orderCreationRateLimit.entries()) {
    const validTimestamps = timestamps.filter(timestamp => now - timestamp < RATE_LIMIT_WINDOW);
    if (validTimestamps.length === 0) {
      orderCreationRateLimit.delete(key);
    } else {
      orderCreationRateLimit.set(key, validTimestamps);
    }
  }
}, RATE_LIMIT_WINDOW);

const SHIPROCKET_EMAIL = process.env.SHIPROCKET_EMAIL;
const SHIPROCKET_PASSWORD = process.env.SHIPROCKET_PASSWORD;
const SHIPROCKET_BASE_URL = "https://apiv2.shiprocket.in/v1";

// Razorpay configuration
const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID;
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET;

// Debug environment variables
console.log('=== ENVIRONMENT VARIABLES DEBUG ===');
console.log('Current working directory:', process.cwd());
console.log('RAZORPAY_KEY_ID:', RAZORPAY_KEY_ID ? 'SET' : 'NOT SET');
console.log('RAZORPAY_KEY_SECRET:', RAZORPAY_KEY_SECRET ? 'SET' : 'NOT SET');
console.log('SHIPROCKET_EMAIL:', SHIPROCKET_EMAIL ? 'SET' : 'NOT SET');
console.log('SHIPROCKET_PASSWORD:', SHIPROCKET_PASSWORD ? 'SET' : 'NOT SET');
console.log('All env vars:', Object.keys(process.env).filter(key => key.includes('RAZORPAY') || key.includes('SHIPROCKET')));

// Initialize Razorpay only if credentials are available
let razorpay = null;
if (RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET) {
  razorpay = new Razorpay({
    key_id: RAZORPAY_KEY_ID,
    key_secret: RAZORPAY_KEY_SECRET,
  });
  console.log('✅ Razorpay initialized successfully');
} else {
  console.warn('❌ Razorpay credentials not found. Payment functionality will be disabled.');
}

let shiprocketToken = null;
let tokenExpiry = 0;

async function getShiprocketToken() {
  const now = Date.now();
  if (shiprocketToken && now < tokenExpiry) return shiprocketToken;
  const res = await axios.post(`${SHIPROCKET_BASE_URL}/external/auth/login`, {
    email: SHIPROCKET_EMAIL,
    password: SHIPROCKET_PASSWORD,
  });
  shiprocketToken = res.data.token;
  tokenExpiry = now + 23 * 60 * 60 * 1000;
  return shiprocketToken;
}

// Payment capture endpoints
app.post('/capture-payment', async (req, res) => {
  try {
    console.log('=== PAYMENT CAPTURE DEBUG ===');
    console.log('Request body:', JSON.stringify(req.body, null, 2));
    console.log('Timestamp:', new Date().toISOString());
    
    const { paymentId, amount, currency = "INR" } = req.body;
    
    if (!paymentId) {
      return res.status(400).json({ 
        success: false, 
        error: "Payment ID is required",
        timestamp: new Date().toISOString()
      });
    }

    if (!razorpay) {
      console.error('Razorpay not initialized');
      return res.status(500).json({ 
        success: false, 
        error: "Razorpay not initialized",
        timestamp: new Date().toISOString()
      });
    }

    console.log('Capturing payment:', paymentId);
    console.log('Amount:', amount);
    console.log('Currency:', currency);

    // Capture the payment
    const captureData = {
      amount: amount * 100, // Convert to paise
      currency: currency
    };

    console.log('Capture data:', JSON.stringify(captureData, null, 2));

    const payment = await razorpay.payments.capture(paymentId, captureData);
    
    console.log('Payment captured successfully:', JSON.stringify(payment, null, 2));

    const captureResponse = {
      success: true, 
      data: {
        paymentId: payment.id,
        status: payment.status,
        amount: payment.amount / 100, // Convert from paise to rupees
        currency: payment.currency,
        capturedAt: payment.captured_at,
        method: payment.method,
        bank: payment.bank,
        card_id: payment.card_id,
        wallet: payment.wallet,
        vpa: payment.vpa,
        email: payment.email,
        contact: payment.contact,
        notes: payment.notes,
        fee: payment.fee,
        tax: payment.tax,
        error_code: payment.error_code,
        error_description: payment.error_description,
        acquirer_data: payment.acquirer_data
      },
      message: 'Payment captured successfully',
      timestamp: new Date().toISOString()
    };

    console.log('✅ Payment capture completed successfully');
    console.log('Capture response:', JSON.stringify(captureResponse, null, 2));

    res.json(captureResponse);
    
  } catch (error) {
    console.error('=== PAYMENT CAPTURE ERROR ===');
    console.error('Error details:', error.message);
    console.error('Error response:', error.response?.data);
    console.error('Error status:', error.response?.status);
    console.error('Full error object:', error);
    console.error('Timestamp:', new Date().toISOString());
    
    // Enhanced error handling
    let errorMessage = "Failed to capture payment";
    let statusCode = 500;
    let errorDetails = {};
    
    if (error.statusCode === 400) {
      errorMessage = "Invalid payment capture request";
      statusCode = 400;
      errorDetails = { invalidRequest: true };
    } else if (error.statusCode === 401) {
      errorMessage = "Authentication failed. Please check Razorpay credentials.";
      statusCode = 401;
      errorDetails = { authError: true };
    } else if (error.statusCode === 404) {
      errorMessage = "Payment not found. Please check the payment ID.";
      statusCode = 404;
      errorDetails = { paymentNotFound: true };
    } else if (error.statusCode === 422) {
      errorMessage = "Payment cannot be captured. It may already be captured or in a different state.";
      statusCode = 422;
      errorDetails = { invalidState: true };
    } else if (error.response?.data?.error?.description) {
      errorMessage = error.response.data.error.description;
      errorDetails = { apiError: error.response.data };
    } else if (error.message) {
      errorMessage = error.message;
      errorDetails = { generalError: true };
    }
    
    const enhancedErrorResponse = {
      success: false, 
      error: errorMessage,
      details: {
        message: error.message,
        response: error.response?.data,
        status: error.response?.status,
        statusCode: error.statusCode,
        ...errorDetails
      },
      timestamp: new Date().toISOString(),
      retryable: statusCode === 500 || statusCode === 408
    };
    
    console.error('Enhanced error response:', JSON.stringify(enhancedErrorResponse, null, 2));
    
    res.status(statusCode).json(enhancedErrorResponse);
  }
});

// Get payment status
app.get('/payment-status/:paymentId', async (req, res) => {
  try {
    console.log('=== PAYMENT STATUS DEBUG ===');
    const { paymentId } = req.params;
    
    if (!paymentId) {
      return res.status(400).json({ 
        success: false, 
        error: "Payment ID is required",
        timestamp: new Date().toISOString()
      });
    }

    if (!razorpay) {
      console.error('Razorpay not initialized');
      return res.status(500).json({ 
        success: false, 
        error: "Razorpay not initialized",
        timestamp: new Date().toISOString()
      });
    }

    console.log('Fetching payment status for:', paymentId);

    const payment = await razorpay.payments.fetch(paymentId);
    
    console.log('Payment status response:', JSON.stringify(payment, null, 2));
    
    const paymentStatus = {
      success: true, 
      data: {
        paymentId: payment.id,
        status: payment.status,
        amount: payment.amount / 100, // Convert from paise
        currency: payment.currency,
        method: payment.method,
        capturedAt: payment.captured_at,
        createdAt: payment.created_at,
        email: payment.email,
        contact: payment.contact,
        notes: payment.notes,
        fee: payment.fee,
        tax: payment.tax,
        error_code: payment.error_code,
        error_description: payment.error_description,
        acquirer_data: payment.acquirer_data,
        bank: payment.bank,
        card_id: payment.card_id,
        wallet: payment.wallet,
        vpa: payment.vpa
      },
      details: {
        paymentId: payment.id,
        status: payment.status,
        timestamp: new Date().toISOString()
      },
      message: 'Payment status retrieved successfully',
      timestamp: new Date().toISOString()
    };
    
    console.log('✅ Payment status retrieved successfully');
    console.log('Status response:', JSON.stringify(paymentStatus, null, 2));
    
    res.json(paymentStatus);
  } catch (error) {
    console.error('=== PAYMENT STATUS ERROR ===');
    console.error('Error details:', error.message);
    console.error('Error response:', error.response?.data);
    console.error('Error status:', error.response?.status);
    console.error('Timestamp:', new Date().toISOString());
    
    res.status(500).json({ 
      success: false, 
      error: error.response?.data?.error?.description || error.message || "Failed to get payment status",
      details: {
        paymentId: req.params.paymentId,
        message: error.message,
        response: error.response?.data,
        status: error.response?.status
      },
      timestamp: new Date().toISOString()
    });
  }
});

// Create Razorpay order with manual capture
app.post('/create-razorpay-order', async (req, res) => {
  try {
    console.log('=== CREATE RAZORPAY ORDER DEBUG ===');
    console.log('Request body:', JSON.stringify(req.body, null, 2));
    
    const { amount, currency = "INR", receipt } = req.body;
    
    if (!amount || amount <= 0) {
      return res.status(400).json({ success: false, error: "Valid amount is required" });
    }

    if (!razorpay) {
      console.error('Razorpay not initialized');
      return res.status(500).json({ success: false, error: "Razorpay not initialized" });
    }

    // Create order with automatic capture
    const orderOptions = {
      amount: amount * 100, // Convert to paise
      currency: currency,
      receipt: receipt || `receipt_${Date.now()}`,
      payment_capture: 1, // 1 = automatic capture, 0 = manual capture
    };

    console.log('Creating Razorpay order with options:', JSON.stringify(orderOptions, null, 2));

    const order = await razorpay.orders.create(orderOptions);
    
    console.log('Razorpay order created:', JSON.stringify(order, null, 2));

    res.json({ 
      success: true, 
      data: {
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        receipt: order.receipt,
        paymentCapture: orderOptions.payment_capture
      }
    });
  } catch (error) {
    console.error('=== CREATE RAZORPAY ORDER ERROR ===');
    console.error('Error details:', error.message);
    console.error('Error response:', error.response?.data);
    console.error('Error status:', error.response?.status);
    
    res.status(500).json({ 
      success: false, 
      error: error.response?.data?.error?.description || error.message || "Failed to create order" 
    });
  }
});

// Test Razorpay connection
app.get('/test-razorpay', async (req, res) => {
  try {
    if (!razorpay) {
      return res.json({ success: false, error: "Razorpay not initialized" });
    }
    
    // Test Razorpay connection by fetching a payment (this will fail with invalid ID but shows connection works)
    try {
      await razorpay.payments.fetch('pay_test123');
    } catch (error) {
      // This is expected to fail, but it shows the connection is working
      console.log('Razorpay connection test - expected error:', error.message);
    }
    
    res.json({ 
      success: true, 
      message: "Razorpay connection working",
      keyId: RAZORPAY_KEY_ID ? 'SET' : 'NOT SET',
      keySecret: RAZORPAY_KEY_SECRET ? 'SET' : 'NOT SET'
    });
  } catch (error) {
    res.json({ success: false, error: error.message });
  }
});

app.post('/create-shipment', checkRateLimit, async (req, res) => {
  try {
    console.log('=== SHIPROCKET BACKEND DEBUG ===');
    console.log('Request body:', JSON.stringify(req.body, null, 2));
    console.log('Environment variables check:');
    console.log('SHIPROCKET_EMAIL:', SHIPROCKET_EMAIL ? 'SET' : 'NOT SET');
    console.log('SHIPROCKET_PASSWORD:', SHIPROCKET_PASSWORD ? 'SET' : 'NOT SET');
    
    const token = await getShiprocketToken();
    console.log('Token obtained successfully');
    
    console.log('Sending order with ID:', req.body.order_id);
    
    // Check if order already exists in Shiprocket with the same order_id
    try {
      const existingOrderResponse = await axios.get(
        `${SHIPROCKET_BASE_URL}/external/orders/show`,
        { 
          headers: { Authorization: `Bearer ${token}` },
          params: { order_id: req.body.order_id }
        }
      );
      console.log('Existing orders check:', JSON.stringify(existingOrderResponse.data, null, 2));
      
      // If order already exists, return the existing order data
      if (existingOrderResponse.data && existingOrderResponse.data.data && existingOrderResponse.data.data.length > 0) {
        console.log('Order already exists in Shiprocket, returning existing data');
        return res.json({ 
          success: true, 
          data: existingOrderResponse.data.data[0],
          message: 'Order already exists in Shiprocket'
        });
      }
    } catch (checkErr) {
      console.log('No existing order found or error checking:', checkErr.message);
    }
    
    // Check if there are any recent orders with similar details to prevent duplicates
    try {
      const recentOrdersResponse = await axios.get(
        `${SHIPROCKET_BASE_URL}/external/orders/show`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      
      if (recentOrdersResponse.data && recentOrdersResponse.data.data) {
        const recentOrders = recentOrdersResponse.data.data;
        const currentTime = new Date();
        
        // Check for orders created in the last 5 minutes with the same customer details
        const duplicateOrder = recentOrders.find(order => {
          const orderTime = new Date(order.order_date);
          const timeDiff = currentTime - orderTime;
          const isRecent = timeDiff < 5 * 60 * 1000; // 5 minutes
          
          const sameCustomer = order.billing_customer_name === req.body.billing_customer_name &&
                             order.billing_email === req.body.billing_email &&
                             order.billing_phone === req.body.billing_phone;
          
          return isRecent && sameCustomer;
        });
        
        if (duplicateOrder) {
          console.log('Found potential duplicate order:', duplicateOrder.order_id);
          return res.json({ 
            success: true, 
            data: duplicateOrder,
            message: 'Duplicate order detected, returning existing order'
          });
        }
      }
    } catch (ordersErr) {
      console.log('Could not fetch recent orders list:', ordersErr.message);
    }
    
    const response = await axios.post(
      `${SHIPROCKET_BASE_URL}/external/orders/create/adhoc`,
      req.body,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    console.log('Shiprocket API response:', JSON.stringify(response.data, null, 2));
    
    // Also try to get the orders list to verify the order was created
    try {
      const ordersResponse = await axios.get(
        `${SHIPROCKET_BASE_URL}/external/orders/show`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      console.log('Orders list response:', JSON.stringify(ordersResponse.data, null, 2));
    } catch (ordersErr) {
      console.log('Could not fetch orders list:', ordersErr.message);
    }
    
    res.json({ success: true, data: response.data });
  } catch (err) {
    console.error('=== SHIPROCKET BACKEND ERROR ===');
    console.error('Error details:', err.message);
    console.error('Error response:', err.response?.data);
    console.error('Error status:', err.response?.status);
    console.error('Full error object:', err);
    
    // Check if it's a pickup location error and provide available locations
    if (err.response?.data?.data?.data) {
      const availableLocations = err.response.data.data.data.map(loc => `${loc.pickup_location} (ID: ${loc.id})`).join(', ');
      res.status(500).json({ 
        success: false, 
        error: `${err.response?.data?.message || err.message}. Available locations: ${availableLocations}` 
      });
    } else {
      res.status(500).json({ success: false, error: err.response?.data?.message || err.message });
    }
  }
});

app.get('/track-shipment/:shipmentId', async (req, res) => {
  try {
    const token = await getShiprocketToken();
    const { shipmentId } = req.params;
    const response = await axios.get(
      `${SHIPROCKET_BASE_URL}/external/courier/track/shipment/${shipmentId}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    
    // Extract AWB number and other details from the response
    const trackingData = response.data;
    const shipmentTrack = trackingData?.tracking_data?.shipment_track?.[0];
    
    const enhancedData = {
      ...trackingData,
      awb: shipmentTrack?.awb_code || null,
      courier_name: shipmentTrack?.courier_name || null,
      status: shipmentTrack?.current_status || null,
      etd: trackingData?.tracking_data?.etd || null,
      track_url: trackingData?.tracking_data?.track_url || null
    };
    
    console.log('Enhanced tracking data:', JSON.stringify(enhancedData, null, 2));
    
    res.json({ success: true, data: enhancedData });
  } catch (err) {
    res.status(500).json({ success: false, error: err.response?.data?.message || err.message });
  }
});

app.get('/order-status/:orderId', async (req, res) => {
  try {
    const token = await getShiprocketToken();
    const { orderId } = req.params;
    const response = await axios.get(
      `${SHIPROCKET_BASE_URL}/external/orders/show/${orderId}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    res.json({ success: true, data: response.data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.response?.data?.message || err.message });
  }
});

// Get latest order details including AWB number
app.get('/order-details/:orderId', async (req, res) => {
  try {
    const token = await getShiprocketToken();
    const { orderId } = req.params;
    
    console.log('=== FETCHING ORDER DETAILS ===');
    console.log('Order ID:', orderId);
    
    // First try to get order details
    let orderDetails = null;
    try {
      const orderResponse = await axios.get(
        `${SHIPROCKET_BASE_URL}/external/orders/show`,
        { 
          headers: { Authorization: `Bearer ${token}` },
          params: { order_id: orderId }
        }
      );
      
      if (orderResponse.data && orderResponse.data.data && orderResponse.data.data.length > 0) {
        orderDetails = orderResponse.data.data[0];
        console.log('Order details found:', JSON.stringify(orderDetails, null, 2));
      }
    } catch (orderErr) {
      console.log('Could not fetch order details:', orderErr.message);
    }
    
    // If we have shipment_id, also try to get tracking details
    let trackingDetails = null;
    if (orderDetails && orderDetails.shipment_id) {
      try {
        const trackingResponse = await axios.get(
          `${SHIPROCKET_BASE_URL}/external/courier/track/shipment/${orderDetails.shipment_id}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        trackingDetails = trackingResponse.data;
        console.log('Tracking details found:', JSON.stringify(trackingDetails, null, 2));
      } catch (trackingErr) {
        console.log('Could not fetch tracking details:', trackingErr.message);
      }
    }
    
    // Combine order and tracking details
    const combinedData = {
      ...orderDetails,
      ...trackingDetails,
      // Ensure AWB number is available from either source
      awb: trackingDetails?.awb || orderDetails?.awb || trackingDetails?.tracking_data?.shipment_track?.[0]?.awb_code || null,
      courier_name: trackingDetails?.courier_name || orderDetails?.courier_name || trackingDetails?.tracking_data?.shipment_track?.[0]?.courier_name || null,
      status: trackingDetails?.status || orderDetails?.status || trackingDetails?.tracking_data?.shipment_track?.[0]?.current_status || null
    };
    
    console.log('Combined data:', JSON.stringify(combinedData, null, 2));
    
    res.json({ 
      success: true, 
      data: combinedData,
      orderId: orderId
    });
  } catch (err) {
    console.error('Order details error:', err.response?.data || err.message);
    res.status(500).json({ 
      success: false, 
      error: err.response?.data?.message || err.message,
      orderId: req.params.orderId
    });
  }
});

// Enhanced auto-wakeup configuration
const AUTO_WAKEUP_CONFIG = {
  enabled: process.env.AUTO_WAKEUP_ENABLED !== 'false', // enabled by default
  interval: parseInt(process.env.AUTO_WAKEUP_INTERVAL) || 10 * 60 * 1000, // 10 minutes default
  endpoints: [
    '/health',
    '/test',
    '/system-status'
  ],
  externalUrls: process.env.AUTO_WAKEUP_URLS ? process.env.AUTO_WAKEUP_URLS.split(',') : [],
  retryAttempts: 3,
  retryDelay: 5000 // 5 seconds
};

// Enhanced health check endpoint for auto-wakeup
app.get('/health', (req, res) => {
  const healthData = {
    status: 'healthy', 
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    memory: process.memoryUsage(),
    autoWakeup: {
      enabled: AUTO_WAKEUP_CONFIG.enabled,
      interval: AUTO_WAKEUP_CONFIG.interval,
      lastPing: global.lastAutoWakeupPing || null
    }
  };
  
  res.json(healthData);
});

// Enhanced auto-wakeup mechanism
let autoWakeupInterval = null;

function startAutoWakeup() {
  if (!AUTO_WAKEUP_CONFIG.enabled) {
    console.log('Auto-wakeup is disabled');
    return;
  }

  if (autoWakeupInterval) {
    clearInterval(autoWakeupInterval);
  }

  autoWakeupInterval = setInterval(async () => {
    await performAutoWakeup();
  }, AUTO_WAKEUP_CONFIG.interval);

  console.log(`Auto-wakeup started with ${AUTO_WAKEUP_CONFIG.interval / 1000}s interval`);
}

async function performAutoWakeup() {
  const timestamp = new Date().toISOString();
  console.log(`=== AUTO WAKEUP PING - ${timestamp} ===`);
  
  try {
    // Ping internal endpoints
    const baseUrl = process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;
    
    for (const endpoint of AUTO_WAKEUP_CONFIG.endpoints) {
      try {
        const response = await fetch(`${baseUrl}${endpoint}`);
        if (response.ok) {
          console.log(`✅ Internal ping successful: ${endpoint}`);
        } else {
          console.log(`⚠️ Internal ping failed: ${endpoint} - Status: ${response.status}`);
        }
      } catch (error) {
        console.log(`❌ Internal ping error: ${endpoint} - ${error.message}`);
      }
    }

    // Ping external URLs if configured
    for (const externalUrl of AUTO_WAKEUP_CONFIG.externalUrls) {
      for (let attempt = 1; attempt <= AUTO_WAKEUP_CONFIG.retryAttempts; attempt++) {
        try {
          const response = await fetch(externalUrl.trim());
          if (response.ok) {
            console.log(`✅ External ping successful: ${externalUrl} (attempt ${attempt})`);
            break;
          } else {
            console.log(`⚠️ External ping failed: ${externalUrl} - Status: ${response.status} (attempt ${attempt})`);
          }
        } catch (error) {
          console.log(`❌ External ping error: ${externalUrl} - ${error.message} (attempt ${attempt})`);
          if (attempt < AUTO_WAKEUP_CONFIG.retryAttempts) {
            await new Promise(resolve => setTimeout(resolve, AUTO_WAKEUP_CONFIG.retryDelay));
          }
        }
      }
    }

    global.lastAutoWakeupPing = timestamp;
    console.log(`✅ Auto-wakeup completed at ${timestamp}`);
    
  } catch (error) {
    console.error(`❌ Auto-wakeup failed: ${error.message}`);
  }
}

// Start auto-wakeup when server starts
startAutoWakeup();

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully...');
  if (autoWakeupInterval) {
    clearInterval(autoWakeupInterval);
  }
  process.exit(0);
});

process.on('SIGINT', () => {
  console.log('SIGINT received, shutting down gracefully...');
  if (autoWakeupInterval) {
    clearInterval(autoWakeupInterval);
  }
  process.exit(0);
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`🚀 Shiprocket backend running on port ${PORT}`);
  console.log(`⏰ Auto-wakeup ${AUTO_WAKEUP_CONFIG.enabled ? 'enabled' : 'disabled'} (${AUTO_WAKEUP_CONFIG.interval / 1000}s interval)`);
  console.log(`🔗 Health check: http://localhost:${PORT}/health`);
  console.log(`📊 System status: http://localhost:${PORT}/system-status`);
}); 