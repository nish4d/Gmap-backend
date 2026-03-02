const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const extractHandler = require('./api/extract');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(bodyParser.json());

// Mount the Vercel Serverless Function as an Express Route
// This allows local testing exactly mimicking Vercel's behavior
app.use('/api/extract', async (req, res) => {
    try {
        await extractHandler(req, res);
    } catch (error) {
        console.error("Local Server Error:", error);
        if (!res.headersSent) {
            res.status(500).json({ error: error.message });
        }
    }
});

app.listen(PORT, () => {
    console.log(`\n🚀 Local Server running at http://localhost:${PORT}`);
    console.log(`📡 Endpoint: POST http://localhost:${PORT}/api/extract`);
    console.log(`ℹ️  This server runs the SAME logic as your Vercel deployment.\n`);
});
