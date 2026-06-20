const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { exec } = require('child_process');
const { promisify } = require('util');
const { v4: uuidv4 } = require('uuid');
require('dotenv').config();

const app = express();
const execAsync = promisify(exec);

// Configuration
const PORT = process.env.PORT || 3000;
const UPLOAD_DIR = path.join(__dirname, 'uploads');

// Create directories if they don't exist
if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

// Middleware
app.use(cors());
app.use(express.json());

// Serve static files
app.use('/uploads', express.static(UPLOAD_DIR));

// Utility function to validate YouTube URL
function isValidYouTubeURL(url) {
    const youtubeRegex = /^(https?:\/\/)?(www\.)?(youtube|youtu|youtube-nocookie|music\.youtube)\.(com|be)\//;
    return youtubeRegex.test(url);
}

// Utility function to sanitize filename
function sanitizeFilename(filename) {
    return filename
        .replace(/[^a-zA-Z0-9_\-. ]/g, '_')
        .replace(/\s+/g, '_')
        .substring(0, 100);
}

// Health check endpoint
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', message: 'Server is running' });
});

// Get video info endpoint
app.post('/api/video-info', async (req, res) => {
    try {
        const { url } = req.body;
        if (!url || !isValidYouTubeURL(url)) {
            return res.status(400).json({ error: 'Invalid YouTube URL' });
        }

        // Use yt-dlp to get video info
        const command = `yt-dlp --dump-json --no-warnings "${url}"`;
        const { stdout } = await execAsync(command, { timeout: 30000 });
        const videoInfo = JSON.parse(stdout);

        res.json({
            success: true,
            title: videoInfo.title || 'YouTube Audio',
            duration: videoInfo.duration || 0,
            thumbnail: videoInfo.thumbnail || '',
            videoId: videoInfo.id || '',
        });
    } catch (error) {
        console.error('Video info error:', error);
        res.status(500).json({ error: 'Failed to fetch video information' });
    }
});

// Convert and download endpoint
app.post('/api/convert', async (req, res) => {
    const conversionId = uuidv4();
    const outputPath = path.join(UPLOAD_DIR, `${conversionId}.mp3`);

    try {
        const { url, title } = req.body;
        if (!url || !isValidYouTubeURL(url)) {
            return res.status(400).json({ error: 'Invalid YouTube URL' });
        }

        // Single step: Download and convert using yt-dlp + ffmpeg
        // This is more memory efficient for Render's free tier
        console.log(`[${conversionId}] Starting conversion for: ${url}`);
        const downloadCommand = `yt-dlp -x --audio-format mp3 --audio-quality 192K --ffmpeg-location /usr/bin/ffmpeg -o "${UPLOAD_DIR}/${conversionId}.%(ext)s" "${url}"`;
        
        await execAsync(downloadCommand, { 
            timeout: 180000, // 3 minutes
            maxBuffer: 1024 * 1024 * 10 
        });

        // Verify file exists
        if (!fs.existsSync(outputPath)) {
            throw new Error('Output file was not created');
        }

        const stats = fs.statSync(outputPath);
        const filename = sanitizeFilename(title || 'audio') + '.mp3';

        res.json({
            success: true,
            downloadUrl: `/uploads/${conversionId}.mp3`,
            filename: filename,
            fileSize: stats.size,
            conversionId: conversionId,
        });

    } catch (error) {
        console.error(`[${conversionId}] Conversion error:`, error);
        if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);

        res.status(500).json({ 
            error: 'Conversion failed',
            details: error.message 
        });
    }
});

// Download endpoint
app.get('/api/download/:conversionId', (req, res) => {
    const { conversionId } = req.params;
    const { filename } = req.query;
    const filepath = path.join(UPLOAD_DIR, `${conversionId}.mp3`);

    if (!fs.existsSync(filepath)) {
        return res.status(404).json({ error: 'File not found' });
    }

    res.download(filepath, filename || 'audio.mp3', (err) => {
        if (!err) {
            // Optional: Delete file after download to save space
            // setTimeout(() => fs.unlinkSync(filepath), 10000);
        }
    });
});

// Start server
app.listen(PORT, () => {
    console.log(`🚀 Backend running on port ${PORT}`);
});
