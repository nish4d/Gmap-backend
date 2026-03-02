const express = require('express');
const app = express();

app.get('/', (req, res) => {
    res.status(200).send("Express running on Vercel � (Correct Setup)");
});

module.exports = app;
