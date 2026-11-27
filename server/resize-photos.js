const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');

async function resizeAllPhotos() {
  const files = fs.readdirSync(UPLOADS_DIR);
  
  for (const file of files) {
    if (!file.startsWith('photo_')) continue;
    
    const filePath = path.join(UPLOADS_DIR, file);
    const stats = fs.statSync(filePath);
    
    // Skip if file is already small (under 100KB)
    if (stats.size < 100 * 1024) continue;
    
    console.log(`Resizing: ${file} (${(stats.size / 1024).toFixed(1)}KB)`);
    
    const tempPath = path.join(UPLOADS_DIR, `temp_${file}`);
    
    await sharp(filePath)
      .resize(150, 150, { fit: 'cover' })
      .jpeg({ quality: 80 })
      .toFile(tempPath);
    
    fs.unlinkSync(filePath);
    fs.renameSync(tempPath, filePath);
    
    const newStats = fs.statSync(filePath);
    console.log(`  → ${(newStats.size / 1024).toFixed(1)}KB (saved ${(stats.size / 1024 - newStats.size / 1024).toFixed(1)}KB)`);
  }
  
  console.log('✅ All photos resized!');
}

resizeAllPhotos().catch(console.error);