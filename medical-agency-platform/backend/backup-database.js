const fs = require('fs');
const path = require('path');

async function backup() {
  // Load environment
  const envPath = path.join(__dirname, '.env');
  const env = {};
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    if (!line || line.trim().startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    env[key] = value;
  }

  const DATABASE_URL = env.DATABASE_URL;
  if (!DATABASE_URL) {
    throw new Error('DATABASE_URL not found in .env');
  }

  // Use Prisma Client to connect
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient({
    datasources: {
      db: {
        url: DATABASE_URL,
      },
    },
  });

  try {
    await prisma.$connect();
    console.log('✓ Connected to database');

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').split('-').slice(0, 4).join('-');
    const backupPath = path.join(__dirname, `backup-${timestamp}.sql`);

    const stream = fs.createWriteStream(backupPath);

    // Write header
    stream.write(`-- PostgreSQL Backup\n`);
    stream.write(`-- Database: medical_agency_platform\n`);
    stream.write(`-- Created: ${new Date().toISOString()}\n`);
    stream.write(`-- Read-only backup for verification only\n\n`);

    // Get all tables and row counts
    console.log('\n--- Table Analysis ---');
    
    const tables = ['app_meta', 'manufacturers', 'medicines', 'import_batches', 'suppliers', 'inventory_batches', 'stock_movements'];
    const rowCounts = {};

    for (const table of tables) {
      const result = await prisma.$queryRawUnsafe(`SELECT COUNT(*)::int as count FROM "${table}"`);
      const count = result[0].count;
      rowCounts[table] = count;
      console.log(`${table}: ${count} rows`);
    }

    // Write row count summary to backup file
    stream.write(`-- ============================================================\n`);
    stream.write(`-- ROW COUNT SUMMARY\n`);
    stream.write(`-- ============================================================\n\n`);
    
    for (const table of tables) {
      stream.write(`-- ${table}: ${rowCounts[table]} rows\n`);
    }
    stream.write('\n');

    // Write data export as SQL INSERT statements for non-empty tables
    stream.write(`-- ============================================================\n`);
    stream.write(`-- DATA EXPORT\n`);
    stream.write(`-- ============================================================\n\n`);

    for (const table of tables) {
      if (rowCounts[table] > 0) {
        stream.write(`-- Table: ${table}\n`);
        const rows = await prisma.$queryRawUnsafe(`SELECT * FROM "${table}"`);
        
        for (const row of rows) {
          const columns = Object.keys(row);
          const values = columns.map(col => {
            const val = row[col];
            if (val === null) return 'NULL';
            if (typeof val === 'boolean') return val ? 'true' : 'false';
            if (typeof val === 'number') return String(val);
            if (typeof val === 'object') return `'${JSON.stringify(val).replace(/'/g, "''")}'`;
            if (typeof val === 'string') {
              // Escape single quotes
              return `'${val.replace(/'/g, "''")}'`;
            }
            return `'${String(val).replace(/'/g, "''")}'`;
          });
          
          stream.write(`INSERT INTO "${table}" (${columns.map(c => `"${c}"`).join(', ')}) VALUES (${values.join(', ')});\n`);
        }
        stream.write('\n');
      }
    }

    stream.end();

    // Wait for stream to finish
    await new Promise((resolve, reject) => {
      stream.on('finish', resolve);
      stream.on('error', reject);
    });

    // Verify backup file
    const stats = fs.statSync(backupPath);
    console.log(`\n✓ Backup file created: ${backupPath}`);
    console.log(`✓ Backup file size: ${stats.size} bytes`);

    // Verify content
    const content = fs.readFileSync(backupPath, 'utf8');
    const lineCount = content.split('\n').length;
    console.log(`✓ Backup file lines: ${lineCount}`);

    // Verify row counts match expectations
    console.log(`\n--- Row Count Verification ---`);
    const errors = [];
    
    if (rowCounts.manufacturers !== 7648) {
      errors.push(`✗ manufacturers: expected 7648, got ${rowCounts.manufacturers}`);
    } else {
      console.log(`✓ manufacturers: 7648 rows`);
    }
    
    if (rowCounts.medicines !== 253973) {
      errors.push(`✗ medicines: expected 253973, got ${rowCounts.medicines}`);
    } else {
      console.log(`✓ medicines: 253973 rows`);
    }
    
    if (rowCounts.import_batches !== 1) {
      errors.push(`✗ import_batches: expected 1, got ${rowCounts.import_batches}`);
    } else {
      console.log(`✓ import_batches: 1 row`);
    }
    
    if (rowCounts.suppliers !== 0) {
      errors.push(`✗ suppliers: expected 0, got ${rowCounts.suppliers}`);
    } else {
      console.log(`✓ suppliers: 0 rows`);
    }
    
    if (rowCounts.inventory_batches !== 0) {
      errors.push(`✗ inventory_batches: expected 0, got ${rowCounts.inventory_batches}`);
    } else {
      console.log(`✓ inventory_batches: 0 rows`);
    }
    
    if (rowCounts.stock_movements !== 0) {
      errors.push(`✗ stock_movements: expected 0, got ${rowCounts.stock_movements}`);
    } else {
      console.log(`✓ stock_movements: 0 rows`);
    }

    if (errors.length > 0) {
      console.log(`\n--- ERRORS ---`);
      errors.forEach(e => console.log(e));
      process.exit(1);
    } else {
      console.log(`\n✓ All row counts match expectations!`);
      console.log(`\nBACKUP_PATH=${backupPath}`);
      process.exit(0);
    }
  } catch (error) {
    console.error('✗ Backup error:', error.message);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

backup();
