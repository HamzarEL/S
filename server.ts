import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

const app = express();
app.use(express.json({ limit: '4mb' }));

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const AI_ACTION_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Short Arabic title describing the proposed edit plan' },
    summary: { type: 'string', description: 'Clear Arabic engineering explanation of why these changes are proposed' },
    actions: {
      type: 'array',
      description: 'Ordered list of structured mutations to apply on the CAD project',
      items: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: [
              'addEntity',
              'updateEntity',
              'deleteEntity',
              'moveToLayer',
              'modifyVertex',
              'updateElevation',
              'setProfileGrade',
              'updateCartouche',
              'updateSettings',
            ],
          },
          id: { type: 'string', description: 'Target entity ID for updateEntity/deleteEntity' },
          entityId: { type: 'string', description: 'Target entity ID for modifyVertex/updateElevation' },
          entityIds: { type: 'array', items: { type: 'string' }, description: 'Target IDs for moveToLayer' },
          layerId: { type: 'string', description: 'Target layer ID for moveToLayer' },
          vertexIndex: { type: 'integer', description: 'Vertex index for modifyVertex' },
          position: {
            type: 'object',
            properties: { x: { type: 'number' }, y: { type: 'number' } },
            required: ['x', 'y'],
          },
          z: { type: 'number', description: 'New elevation Z (meters)' },
          startZ: { type: 'number', description: 'Profile grade start elevation Z (meters)' },
          slopePct: { type: 'number', description: 'Profile grade slope (%)' },
          reason: { type: 'string', description: 'Brief Arabic reason for this specific action' },
          patchJson: { type: 'string', description: 'JSON string for patch/entity/newLayer payload' },
        },
        required: ['type'],
      },
    },
  },
  required: ['title', 'summary', 'actions'],
};

const SYSTEM_INSTRUCTION = `أنت مهندس CAD ومساحة وطبوغرافيا وVRD خبير تعمل داخل برنامج هندسي لتعديل مخطط قطعة أرض (T31416/36).
مهمتك: قراءة ملخص بيانات المشروع الحالية (النقاط، الخطوط، المضلعات، الطبقات، البلوكات، المحور، شبكات VRD، والإعدادات) ثم تحويل طلب المستخدم إلى خطة تعديلات مهيكلة وآمنة بصيغة JSON فقط.

قواعد صارمة:
1. لا تعدّل خارج حدود المنطق الهندسي، واستخدم فقط الـ IDs الموجودة فعلياً في ملخص المشروع عند التعديل أو الحذف أو النقل.
2. أنواع العمليات المسموح بها:
   - moveToLayer: مع entityIds و layerId (ويمكن patchJson لكائن newLayer إذا كانت الطبقة جديدة {id, name, color, lineStyle, lineWidth, visible, locked}).
   - deleteEntity: مع id.
   - updateEntity: مع id و patchJson (مثل {"name":"...","hatch":"road"}).
   - addEntity: مع patchJson لكائن CadEntity كامل وصحيح (kind: point|line|polyline|polygon|block|vrd_node|vrd_pipe|text).
   - modifyVertex: مع entityId و vertexIndex و position {x,y}.
   - updateElevation: مع entityId و z.
   - setProfileGrade: مع startZ و slopePct.
   - updateCartouche: مع patchJson ({paperSize, orientation, scaleDenom, projectTitle, clientName, engineerName}).
   - updateSettings: مع patchJson ({roadHalfWidthM, showTin, showContours, showHabillage, contourMinorIntervalM}).
3. أجب دائماً باللغة العربية الواضحة والمهنية في title و summary و reason.
4. حافظ على الإحداثيات المحلية للقطعة ضمن النطاق التقريبي x ∈ [0, 12], y ∈ [0, 9] (بالأمتار).`;

app.post('/api/ai/plan', async (req, res) => {
  try {
    const { prompt, mode, projectSummary } = req.body ?? {};
    if (typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'يرجى إدخال أمر هندسي واضح.' });
      return;
    }

    const ai = getGeminiClient();
    const safeMode = typeof mode === 'string' ? mode : 'ai_copilot';
    const userPayload = JSON.stringify({
      toolMode: safeMode,
      instruction: prompt.trim().slice(0, 2000),
      projectSummary: projectSummary ?? {},
    });

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: SYSTEM_INSTRUCTION,
      input: userPayload,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: AI_ACTION_PLAN_SCHEMA,
      },
      generation_config: {
        thinking_level: 'low',
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      res.status(502).json({ error: 'لم يُرجِع النموذج خطة تعديلات صالحة.' });
      return;
    }

    const parsed = JSON.parse(rawText) as {
      title: string;
      summary: string;
      actions: Array<Record<string, unknown>>;
    };

    // Normalize patchJson strings into structured objects matching AiAction
    const actions = (parsed.actions ?? []).map((act) => {
      const out: Record<string, unknown> = { type: act.type, reason: act.reason };
      let extra: Record<string, unknown> = {};
      if (typeof act.patchJson === 'string' && act.patchJson.trim()) {
        try {
          extra = JSON.parse(act.patchJson);
        } catch {
          extra = {};
        }
      }
      if (act.type === 'addEntity') {
        out.entity = extra;
      } else if (act.type === 'updateEntity') {
        out.id = act.id;
        out.patch = extra;
      } else if (act.type === 'deleteEntity') {
        out.id = act.id;
      } else if (act.type === 'moveToLayer') {
        out.entityIds = Array.isArray(act.entityIds) ? act.entityIds : [];
        out.layerId = act.layerId;
        if (extra && Object.keys(extra).length > 0) out.newLayer = extra;
      } else if (act.type === 'modifyVertex') {
        out.entityId = act.entityId;
        out.vertexIndex = act.vertexIndex;
        out.position = act.position;
      } else if (act.type === 'updateElevation') {
        out.entityId = act.entityId;
        out.z = act.z;
      } else if (act.type === 'setProfileGrade') {
        out.startZ = act.startZ;
        out.slopePct = act.slopePct;
      } else if (act.type === 'updateCartouche') {
        out.patch = extra;
      } else if (act.type === 'updateSettings') {
        out.patch = extra;
      }
      return out;
    });

    res.json({
      title: parsed.title || 'خطة التعديلات المقترحة',
      summary: parsed.summary || '',
      actions,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'خطأ غير متوقع في خادم الذكاء الاصطناعي';
    res.status(500).json({ error: message });
  }
});

async function startServer() {
  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Engineering CAD server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
