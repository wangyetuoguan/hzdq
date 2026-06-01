const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const nodemailer = require('nodemailer');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// 中间件
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// 初始化SQLite数据库
const db = new sqlite3.Database('./certificates.db');

// 创建申请表
db.run(`CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cert_number TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  position TEXT NOT NULL,
  apply_date DATETIME DEFAULT CURRENT_TIMESTAMP,
  status TEXT DEFAULT 'approved',
  email_sent INTEGER DEFAULT 0
)`);

// 生成唯一证件编号 (格式: GLD + 年月日 + 4位随机数)
function generateCertNumber() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const random = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
  return `GLD${year}${month}${day}${random}`;
}

// 邮件发送配置 (使用Ethereal测试邮件服务，无需真实邮箱)
let mailTransporter = null;
let testEmailAccount = null;

// 初始化测试邮件账户
async function initMailTransporter() {
  try {
    // 创建Ethereal测试账户
    testEmailAccount = await nodemailer.createTestAccount();
    mailTransporter = nodemailer.createTransport({
      host: 'smtp.ethereal.email',
      port: 587,
      secure: false,
      auth: {
        user: testEmailAccount.user,
        pass: testEmailAccount.pass,
      },
    });
    console.log('✅ 邮件服务已初始化');
    console.log(`📧 测试邮件账户: ${testEmailAccount.user}`);
    console.log(`🔑 密码: ${testEmailAccount.pass}`);
    console.log('📬 发送的邮件可在 https://ethereal.email/messages 查看（使用上述账户登录）\n');
  } catch (error) {
    console.error('❌ 邮件服务初始化失败:', error.message);
    mailTransporter = null;
  }
}

// 发送邮件通知函数
async function sendCertEmail(toEmail, name, certNumber, position) {
  if (!mailTransporter) {
    console.log('⚠️ 邮件服务未就绪，无法发送邮件');
    return { success: false, error: '邮件服务未初始化' };
  }

  const subject = '【群友理事会】证件申领成功通知';
  const htmlContent = `
    <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 10px; background-color: #f9f9f9;">
      <div style="text-align: center; margin-bottom: 20px;">
        <h2 style="color: #2c3e50; margin-bottom: 5px;">群友理事会</h2>
        <p style="color: #7f8c8d; margin-top: 0;">Friends Council Certificate</p>
      </div>
      <div style="background-color: white; padding: 20px; border-radius: 8px; box-shadow: 0 2px 5px rgba(0,0,0,0.1);">
        <h3 style="color: #27ae60; margin-top: 0;">✅ 证件申领成功</h3>
        <p>尊敬的 <strong>${name}</strong>，您好！</p>
        <p>您已成功申领群友理事会证件，详细信息如下：</p>
        <table style="width: 100%; margin: 15px 0; border-collapse: collapse;">
          <tr><td style="padding: 8px 0;"><strong>证件编号：</strong></td><td style="padding: 8px 0;">${certNumber}</td></tr>
          <tr><td style="padding: 8px 0;"><strong>姓　　名：</strong></td><td style="padding: 8px 0;">${name}</td></tr>
          <tr><td style="padding: 8px 0;"><strong>理事会职务：</strong></td><td style="padding: 8px 0;">${position}</td></tr>
          <tr><td style="padding: 8px 0;"><strong>有效日期：</strong></td><td style="padding: 8px 0;">永久有效</td></tr>
        </table>
        <p style="border-top: 1px solid #eee; padding-top: 15px; font-size: 14px; color: #555;">此邮件为系统自动发送，请勿直接回复。如有疑问，请联系群友理事会秘书处。</p>
        <div style="text-align: center; margin-top: 20px;">
          <span style="background-color: #2c3e50; color: white; padding: 5px 15px; border-radius: 20px; font-size: 12px;">群友理事会官方电子凭证</span>
        </div>
      </div>
    </div>
  `;

  const textContent = `群友理事会证件申领成功\n\n证件编号：${certNumber}\n姓名：${name}\n职务：${position}\n有效日期：永久有效\n\n此邮件为系统自动发送。`;

  try {
    const info = await mailTransporter.sendMail({
      from: `"群友理事会" <${testEmailAccount?.user || 'noreply@friends-council.org'}>`,
      to: toEmail,
      subject: subject,
      text: textContent,
      html: htmlContent,
    });
    console.log(`📧 邮件已发送至 ${toEmail}`);
    console.log(`🔗 预览链接: ${nodemailer.getTestMessageUrl(info)}`);
    return { success: true, previewUrl: nodemailer.getTestMessageUrl(info) };
  } catch (error) {
    console.error(`❌ 邮件发送失败 (${toEmail}):`, error.message);
    return { success: false, error: error.message };
  }
}

// API: 提交申领申请
app.post('/api/apply', async (req, res) => {
  const { name, email, phone, position } = req.body;

  if (!name || !email || !phone || !position) {
    return res.status(400).json({ success: false, message: '请填写所有必填字段' });
  }
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    return res.status(400).json({ success: false, message: '邮箱格式不正确' });
  }
  if (!/^1[3-9]\d{9}$/.test(phone) && !/^\d{7,15}$/.test(phone)) {
    if (phone.length < 7 || phone.length > 15) {
      return res.status(400).json({ success: false, message: '手机号格式不正确' });
    }
  }

  let certNumber;
  let isUnique = false;
  while (!isUnique) {
    certNumber = generateCertNumber();
    const existing = await new Promise((resolve) => {
      db.get('SELECT id FROM applications WHERE cert_number = ?', [certNumber], (err, row) => {
        resolve(row);
      });
    });
    if (!existing) isUnique = true;
  }

  const insertSql = `INSERT INTO applications (cert_number, name, email, phone, position, apply_date, status, email_sent) 
                     VALUES (?, ?, ?, ?, ?, datetime('now'), 'approved', 0)`;
  db.run(insertSql, [certNumber, name, email, phone, position], async function(err) {
    if (err) {
      console.error('数据库插入失败:', err);
      return res.status(500).json({ success: false, message: '提交失败，请稍后重试' });
    }

    const applicationId = this.lastID;
    
    let emailResult = { success: false };
    try {
      emailResult = await sendCertEmail(email, name, certNumber, position);
      if (emailResult.success) {
        db.run('UPDATE applications SET email_sent = 1 WHERE id = ?', [applicationId]);
      }
    } catch (emailErr) {
      console.error('邮件发送异常:', emailErr);
    }

    res.status(201).json({
      success: true,
      message: '申领成功！',
      data: {
        certNumber,
        name,
        email,
        phone,
        position,
        applyDate: new Date().toLocaleString(),
        emailSent: emailResult.success,
        emailPreviewUrl: emailResult.previewUrl || null
      }
    });
  });
});

// API: 查询证件信息（通过邮箱或证件号）
app.get('/api/query', (req, res) => {
  const { email, certNumber } = req.query;
  
  if (!email && !certNumber) {
    return res.status(400).json({ success: false, message: '请提供邮箱或证件编号进行查询' });
  }

  let sql = 'SELECT cert_number, name, email, phone, position, apply_date, status FROM applications WHERE ';
  let params = [];
  
  if (email && certNumber) {
    sql += 'email = ? AND cert_number = ?';
    params = [email, certNumber];
  } else if (email) {
    sql += 'email = ?';
    params = [email];
  } else {
    sql += 'cert_number = ?';
    params = [certNumber];
  }
  
  db.all(sql, params, (err, rows) => {
    if (err) {
      console.error('查询失败:', err);
      return res.status(500).json({ success: false, message: '查询失败' });
    }
    res.json({ success: true, data: rows });
  });
});

// API: 管理员获取所有申请（需要密钥）
app.get('/api/admin/applications', (req, res) => {
  const key = req.query.key;
  if (key !== 'admin123') {
    return res.status(403).json({ success: false, message: '管理员密钥错误' });
  }
  
  db.all('SELECT id, cert_number, name, email, phone, position, apply_date, status, email_sent FROM applications ORDER BY id DESC', (err, rows) => {
    if (err) {
      return res.status(500).json({ success: false, message: '获取数据失败' });
    }
    res.json({ success: true, data: rows });
  });
});

// 提供管理页面
app.get('/admin', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8">
      <title>群友理事会 - 管理后台</title>
      <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background: #1a2a3a; padding: 20px; }
        .container { max-width: 1200px; margin: 0 auto; background: white; border-radius: 12px; padding: 24px; box-shadow: 0 10px 30px rgba(0,0,0,0.2); }
        h1 { color: #2c3e50; margin-bottom: 10px; }
        .key-input { display: flex; gap: 10px; margin: 20px 0; align-items: center; }
        .key-input input { padding: 10px; border: 1px solid #ddd; border-radius: 6px; flex: 1; }
        .key-input button { padding: 10px 20px; background: #27ae60; color: white; border: none; border-radius: 6px; cursor: pointer; }
        .key-input button:hover { background: #219a52; }
        table { width: 100%; border-collapse: collapse; margin-top: 20px; font-size: 14px; }
        th, td { border: 1px solid #ddd; padding: 10px; text-align: left; }
        th { background: #34495e; color: white; }
        tr:nth-child(even) { background: #f9f9f9; }
        .status { padding: 4px 8px; border-radius: 12px; font-size: 12px; background: #e8f5e9; color: #2e7d32; }
        .no-data { text-align: center; padding: 40px; color: #666; }
        .email-sent { color: #27ae60; font-weight: bold; }
        .email-pending { color: #e67e22; }
      </style>
    </head>
    <body>
      <div class="container">
        <h1>🔐 理事会证件管理系统</h1>
        <p>管理员后台 - 请输入密钥查看所有申领记录</p>
        <div class="key-input">
          <input type="password" id="adminKey" placeholder="管理员密钥 (默认: admin123)" value="admin123">
          <button onclick="loadData()">🔑 验证并加载</button>
        </div>
        <div id="resultArea">
          <p style="text-align:center; color:#888;">请输入密钥后点击加载</p>
        </div>
      </div>
      <script>
        async function loadData() {
          const key = document.getElementById('adminKey').value;
          const resultDiv = document.getElementById('resultArea');
          resultDiv.innerHTML = '<p style="text-align:center;">加载中...</p>';
          
          try {
            const res = await fetch('/api/admin/applications?key=' + encodeURIComponent(key));
            const data = await res.json();
            if (!data.success) {
              resultDiv.innerHTML = '<p style="color:red; text-align:center;">❌ ' + data.message + '</p>';
              return;
            }
            if (data.data.length === 0) {
              resultDiv.innerHTML = '<p class="no-data">暂无申领记录</p>';
              return;
            }
            let html = '<table><thead><tr><th>ID</th><th>证件编号</th><th>姓名</th><th>邮箱</th><th>手机</th><th>职务</th><th>申请日期</th><th>邮件状态</th></tr></thead><tbody>';
            for (let row of data.data) {
              html += \`<tr>
                <td>\${row.id}</td>
                <td><strong>\${row.cert_number}</strong></td>
                <td>\${row.name}</td>
                <td>\${row.email}</td>
                <td>\${row.phone}</td>
                <td>\${row.position}</td>
                <td>\${row.apply_date}</td>
                <td class="\${row.email_sent ? 'email-sent' : 'email-pending'}">\${row.email_sent ? '✅ 已发送' : '⏳ 待发送'}</td>
              </tr>\`;
            }
            html += '</tbody></table>';
            resultDiv.innerHTML = html;
          } catch (err) {
            resultDiv.innerHTML = '<p style="color:red; text-align:center;">请求失败: ' + err.message + '</p>';
          }
        }
      </script>
    </body>
    </html>
  `);
});

// 主页面 - 群友理事会证件申领系统
app.get('/', (req, res) => {
  res.send(`
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=yes">
  <title>群友理事会 · 官方证件申领系统</title>
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
      font-family: 'Segoe UI', 'Poppins', 'Roboto', sans-serif;
    }
    body {
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      min-height: 100vh;
      padding: 20px;
    }
    .container {
      max-width: 1300px;
      margin: 0 auto;
    }
    .header {
      text-align: center;
      margin-bottom: 40px;
      padding: 20px;
      background: rgba(255,255,255,0.1);
      backdrop-filter: blur(10px);
      border-radius: 60px;
      box-shadow: 0 8px 20px rgba(0,0,0,0.1);
    }
    .header h1 {
      font-size: 2.5rem;
      color: white;
      text-shadow: 2px 2px 4px rgba(0,0,0,0.2);
      letter-spacing: 2px;
    }
    .header p {
      color: rgba(255,255,255,0.9);
      margin-top: 10px;
      font-size: 1.1rem;
    }
    .badge {
      display: inline-block;
      background: gold;
      color: #2c3e50;
      padding: 5px 15px;
      border-radius: 30px;
      font-size: 0.8rem;
      font-weight: bold;
      margin-top: 12px;
    }
    .grid-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 30px;
    }
    @media (max-width: 850px) {
      .grid-2 {
        grid-template-columns: 1fr;
        gap: 25px;
      }
    }
    .card {
      background: white;
      border-radius: 28px;
      padding: 28px;
      box-shadow: 0 20px 35px rgba(0,0,0,0.2);
      transition: transform 0.2s ease;
    }
    .card:hover {
      transform: translateY(-5px);
    }
    .card-title {
      font-size: 1.8rem;
      font-weight: 700;
      margin-bottom: 20px;
      background: linear-gradient(120deg, #2c3e50, #3498db);
      background-clip: text;
      -webkit-background-clip: text;
      color: transparent;
      border-left: 5px solid #f1c40f;
      padding-left: 18px;
    }
    .form-group {
      margin-bottom: 20px;
    }
    label {
      display: block;
      margin-bottom: 8px;
      font-weight: 600;
      color: #2c3e50;
    }
    input, select {
      width: 100%;
      padding: 14px 16px;
      border: 2px solid #e0e0e0;
      border-radius: 16px;
      font-size: 1rem;
      transition: all 0.2s;
      outline: none;
    }
    input:focus, select:focus {
      border-color: #3498db;
      box-shadow: 0 0 0 3px rgba(52,152,219,0.2);
    }
    button {
      background: linear-gradient(95deg, #2c3e50, #3498db);
      color: white;
      border: none;
      padding: 14px 28px;
      border-radius: 40px;
      font-size: 1rem;
      font-weight: bold;
      cursor: pointer;
      width: 100%;
      transition: all 0.3s;
      box-shadow: 0 4px 10px rgba(0,0,0,0.1);
    }
    button:hover {
      transform: scale(1.02);
      filter: brightness(1.05);
      box-shadow: 0 6px 15px rgba(0,0,0,0.2);
    }
    .result-area {
      margin-top: 25px;
      background: #f8f9fa;
      border-radius: 20px;
      padding: 18px;
      display: none;
    }
    .result-area.show {
      display: block;
      animation: fadeInUp 0.4s ease;
    }
    @keyframes fadeInUp {
      from {
        opacity: 0;
        transform: translateY(15px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }
    .cert-card {
      background: linear-gradient(135deg, #f5f7fa 0%, #e9edf2 100%);
      border-radius: 24px;
      padding: 20px;
      text-align: center;
      border: 1px solid rgba(255,215,0,0.5);
      position: relative;
    }
    .cert-card h3 {
      color: #2c3e50;
      margin-bottom: 15px;
      font-size: 1.5rem;
    }
    .cert-number {
      font-family: monospace;
      font-size: 1.4rem;
      background: #2c3e50;
      display: inline-block;
      padding: 8px 20px;
      border-radius: 40px;
      color: #f1c40f;
      letter-spacing: 1px;
      margin: 12px 0;
    }
    .cert-detail {
      text-align: left;
      background: white;
      padding: 15px;
      border-radius: 20px;
      margin: 15px 0;
    }
    .cert-detail p {
      margin: 8px 0;
      font-size: 1rem;
    }
    .email-note {
      background: #e8f5e9;
      padding: 12px;
      border-radius: 16px;
      font-size: 0.85rem;
      color: #2e7d32;
    }
    .query-result-item {
      background: white;
      border-radius: 18px;
      padding: 15px;
      margin-bottom: 12px;
      border-left: 5px solid #27ae60;
    }
    footer {
      text-align: center;
      margin-top: 50px;
      padding: 20px;
      color: rgba(255,255,255,0.7);
    }
    .loading {
      opacity: 0.6;
      pointer-events: none;
    }
  </style>
</head>
<body>
<div class="container">
  <div class="header">
    <h1>🏛️ 群友理事会</h1>
    <p>Friends Council | 官方电子证件申领系统</p>
    <div class="badge">⚜️ 理事专属 · 永久凭证 ⚜️</div>
  </div>

  <div class="grid-2">
    <!-- 左侧申领表单 -->
    <div class="card">
      <div class="card-title">📜 证件申领</div>
      <form id="applyForm">
        <div class="form-group">
          <label>👤 真实姓名</label>
          <input type="text" id="name" placeholder="例：张明远" required>
        </div>
        <div class="form-group">
          <label>📧 电子邮箱</label>
          <input type="email" id="email" placeholder="接收电子证件与通知" required>
        </div>
        <div class="form-group">
          <label>📱 手机号码</label>
          <input type="tel" id="phone" placeholder="用于核验身份" required>
        </div>
        <div class="form-group">
          <label>🎖️ 理事会职务</label>
          <select id="position">
            <option value="常务理事">常务理事</option>
            <option value="荣誉理事">荣誉理事</option>
            <option value="高级会员">高级会员</option>
            <option value="理事成员">理事成员</option>
            <option value="资深顾问">资深顾问</option>
          </select>
        </div>
        <button type="submit" id="submitBtn">✨ 立即申领证件 ✨</button>
      </form>
      <div id="applyResult" class="result-area"></div>
    </div>

    <!-- 右侧查询证件 -->
    <div class="card">
      <div class="card-title">🔍 证件查询</div>
      <div class="form-group">
        <label>📧 邮箱地址 或 证件编号</label>
        <input type="text" id="queryValue" placeholder="输入注册邮箱 或 证件号 (例: GLD2025...)" autocomplete="off">
      </div>
      <button id="queryBtn">🔎 查询我的证件</button>
      <div id="queryResult" class="result-area"></div>
      <div style="margin-top: 20px; font-size: 12px; color: #7f8c8d; text-align: center;">
        ⚡ 提交后系统将通过邮件发送电子凭证（含证件编号），请留意查收
      </div>
    </div>
  </div>
  <footer>© 群友理事会秘书处 | 官方电子证件永久有效 | 邮件通知已集成</footer>
</div>

<script>
  const API_BASE = '';

  const applyForm = document.getElementById('applyForm');
  const submitBtn = document.getElementById('submitBtn');
  const applyResultDiv = document.getElementById('applyResult');

  applyForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('name').value.trim();
    const email = document.getElementById('email').value.trim();
    const phone = document.getElementById('phone').value.trim();
    const position = document.getElementById('position').value;

    if (!name || !email || !phone) {
      showResult(applyResultDiv, '⚠️ 请完整填写所有字段', false);
      return;
    }
    if (!/^[^\\s@]+@([^\\s@]+\\.)+[^\\s@]+$/.test(email)) {
      showResult(applyResultDiv, '❌ 邮箱格式不正确', false);
      return;
    }

    submitBtn.classList.add('loading');
    submitBtn.textContent = '处理中，请稍候...';

    try {
      const response = await fetch('/api/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, phone, position })
      });
      const data = await response.json();
      if (data.success) {
        const cert = data.data;
        let emailInfo = '';
        if (cert.emailSent && cert.emailPreviewUrl) {
          emailInfo = \`<div class="email-note">📬 邮件已发送至 \${cert.email}<br>🔗 <a href="\${cert.emailPreviewUrl}" target="_blank" style="color:#27ae60;">点击预览邮件内容</a> (测试环境)</div>\`;
        } else if (cert.emailSent) {
          emailInfo = \`<div class="email-note">✅ 系统已向 \${cert.email} 发送邮件通知，请注意查收。</div>\`;
        } else {
          emailInfo = \`<div class="email-note">⚠️ 邮件发送可能延迟，请联系管理员。您的证件编号已生成，请妥善保管。</div>\`;
        }
        const certHtml = \`
          <div class="cert-card">
            <h3>🏅 群友理事会电子证件</h3>
            <div class="cert-number">\${cert.certNumber}</div>
            <div class="cert-detail">
              <p><strong>姓名：</strong> \${cert.name}</p>
              <p><strong>职务：</strong> \${cert.position}</p>
              <p><strong>申领日期：</strong> \${cert.applyDate}</p>
              <p><strong>有效期：</strong> 永久有效</p>
            </div>
            \${emailInfo}
            <p style="margin-top:12px; font-size:12px; color:#555;">★ 此证件为理事会官方电子凭证 ★</p>
          </div>
        \`;
        showResult(applyResultDiv, certHtml, true, true);
        document.getElementById('name').value = '';
        document.getElementById('phone').value = '';
      } else {
        showResult(applyResultDiv, '❌ ' + (data.message || '提交失败，请重试'), false);
      }
    } catch (err) {
      console.error(err);
      showResult(applyResultDiv, '❌ 网络错误，请稍后再试', false);
    } finally {
      submitBtn.classList.remove('loading');
      submitBtn.textContent = '✨ 立即申领证件 ✨';
    }
  });

  const queryBtn = document.getElementById('queryBtn');
  const queryValue = document.getElementById('queryValue');
  const queryResultDiv = document.getElementById('queryResult');

  queryBtn.addEventListener('click', async () => {
    const keyword = queryValue.value.trim();
    if (!keyword) {
      showResult(queryResultDiv, '📛 请输入邮箱地址或证件编号进行查询', false);
      return;
    }

    queryBtn.classList.add('loading');
    queryBtn.textContent = '查询中...';

    try {
      let url = '/api/query?';
      if (keyword.includes('@')) {
        url += \`email=\${encodeURIComponent(keyword)}\`;
      } else {
        url += \`certNumber=\${encodeURIComponent(keyword)}\`;
      }
      const response = await fetch(url);
      const data = await response.json();
      if (data.success && data.data.length > 0) {
        let resultsHtml = '<div style="margin-bottom:12px;"><strong>📌 查询到以下证件：</strong></div>';
        data.data.forEach(cert => {
          resultsHtml += \`
            <div class="query-result-item">
              <div><span style="font-weight:bold;">证件号：</span><span style="font-family:monospace; background:#2c3e50; color:#f1c40f; padding:2px 8px; border-radius:30px;">\${cert.cert_number}</span></div>
              <div><span style="font-weight:bold;">姓名：</span>\${cert.name}</div>
              <div><span style="font-weight:bold;">职务：</span>\${cert.position}</div>
              <div><span style="font-weight:bold;">申领日期：</span>\${new Date(cert.apply_date).toLocaleString()}</div>
              <div><span style="font-weight:bold;">状态：</span><span style="color:#27ae60;">✅ 已生效</span></div>
            </div>
          \`;
        });
        showResult(queryResultDiv, resultsHtml, true, true);
      } else {
        showResult(queryResultDiv, '🔍 未找到相关证件，请确认邮箱或证件号是否正确', false);
      }
    } catch (err) {
      showResult(queryResultDiv, '❌ 查询失败，请重试', false);
    } finally {
      queryBtn.classList.remove('loading');
      queryBtn.textContent = '🔎 查询我的证件';
    }
  });

  function showResult(container, content, isSuccess, isHtml = false) {
    container.classList.add('show');
    if (isHtml) {
      container.innerHTML = content;
    } else {
      container.innerHTML = \`<div style="padding:12px; border-radius:16px; background:\${isSuccess ? '#e8f5e9' : '#ffebee'}; color:\${isSuccess ? '#2e7d32' : '#c62828'};">\${content}</div>\`;
    }
    if (!isSuccess) {
      setTimeout(() => {
        if (container.innerHTML === content || container.innerHTML.includes(content)) {
          container.classList.remove('show');
        }
      }, 5000);
    }
  }
</script>
</body>
</html>
  `);
});

// 启动服务器前初始化邮件
async function startServer() {
  await initMailTransporter();
  app.listen(PORT, () => {
    console.log(`
╔══════════════════════════════════════════════════╗
║   🎉 群友理事会证件申领系统已启动 🎉            ║
║                                                  ║
║   📍 访问地址: http://localhost:${PORT}          ║
║   🔐 管理员后台: http://localhost:${PORT}/admin   ║
║        (管理员密钥: admin123)                    ║
║                                                  ║
║   ✉️  邮件功能: 使用 Ethereal 测试服务           ║
║   每次发送邮件后控制台会显示预览链接             ║
╚══════════════════════════════════════════════════╝
    `);
  });
}

startServer().catch(err => {
  console.error('启动失败:', err);
  app.listen(PORT, () => {
    console.log(`⚠️ 服务器启动但邮件服务异常: ${err.message}`);
    console.log(`访问 http://localhost:${PORT} 可使用系统（但邮件发送可能不可用）`);
  });
});