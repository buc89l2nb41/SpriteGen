// SpriteGen MCP 플러그인 (stdio). MakerHub 플러그인 약속(contract 1)을 따릅니다.
// 실행: node --import tsx server/mcp/server.ts   (SpriteGen 폴더에서)
// 표준 출력은 MCP 메시지 전용입니다. 기록은 log()(표준 오류)로만 씁니다. 키 값은 어디에도 남기지 않습니다.
//
// 웹 화면(npm run dev)과 같은 .gen 폴더를 씁니다. 진행 표시(.gen/live.json)가 있으면 생성하지 않습니다.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { characterPath, findAgent, readKeyFile } from "../cursorImage";
import { generateFalClip, readFalKey } from "../falVideo";
import { saveCharacter } from "../characters";
import { clearLive, readLive, setLive } from "../live";
import { spriteFromVideo } from "../spriteVideo";
import { runJob, log, PluginError, HUB_MODE, OUTPUT_DIR, type Extra } from "./hub";

const envPath = path.resolve(process.cwd(), ".env");
const genDir = path.dirname(characterPath);

const server = new McpServer({ name: "spritegen", version: "0.1.0" });

// ---------- 상태 (무료) ----------
server.registerTool(
  "status",
  {
    title: "SpriteGen 상태",
    description:
      "생성에 필요한 것이 준비됐는지 봅니다: fal 키(영상 생성), Cursor 키와 에이전트(기준 그림 그리기), 기준 그림, 진행 중인 생성. 키 값은 돌려주지 않습니다. 돈이 들지 않습니다.",
    inputSchema: {},
  },
  (args, extra) =>
    runJob({ tool: "status", args, extra: extra as unknown as Extra, paid: false, schema: z.object({}) }, async (job) => {
      const status = {
        fal: Boolean(readFalKey(envPath)),
        cursorKey: Boolean(readKeyFile(envPath)),
        agent: Boolean(findAgent()),
        character: existsSync(characterPath),
        live: readLive(),
      };
      writeFileSync(path.join(job.dir, "status.json"), JSON.stringify(status, null, 2) + "\n");
      await job.progress(1, 1, "확인했습니다");
      return { files: ["status.json"] };
    }),
);

// ---------- 기준 그림 올리기 (무료, 기존 기준 그림을 덮어씀) ----------
const characterShape = {
  image: z.string().min(1).describe("기준 그림 파일의 절대 경로 (PNG, JPEG, WebP, 6MB 안)"),
};

server.registerTool(
  "set_character",
  {
    title: "기준 그림 올리기",
    description:
      "생성에 쓸 기준 캐릭터 그림을 바꿉니다. SpriteGen의 기준 그림(.gen/character.png) 하나를 덮어씁니다. 생성 중에는 바꾸지 않습니다. 돈이 들지 않습니다.",
    inputSchema: characterShape,
  },
  (args, extra) =>
    runJob({ tool: "set_character", args, extra: extra as unknown as Extra, paid: false, schema: z.object(characterShape) }, async (job) => {
      const file = path.resolve(args.image);
      if (!existsSync(file) || !statSync(file).isFile()) throw new PluginError("bad_input", `없는 파일입니다: ${file}`);
      if (!/\.(png|jpe?g|webp)$/i.test(file)) throw new PluginError("bad_input", "PNG, JPEG, WebP만 올릴 수 있습니다.");
      if (statSync(file).size > 6 * 1024 * 1024) throw new PluginError("bad_input", "6MB 안의 그림만 올릴 수 있습니다.");
      if (readLive()) throw new PluginError("busy", "생성이 진행 중이라 기준 그림을 바꾸지 않습니다.");
      await saveCharacter(readFileSync(file));
      copyFileSync(characterPath, path.join(job.dir, "character.png"));
      return { files: ["character.png"] };
    }),
);

// ---------- 문장으로 8칸 스프라이트 만들기 (유료) ----------
const generateShape = {
  motion: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/).describe("동작 영문 이름 (예: punch). 영문, 숫자, _, -만, 40자 안"),
  action: z.string().min(1).max(80).describe("몸이 하는 일 (예: 주먹을 한 번 내지른다). 80자 안"),
  name: z.string().max(40).optional().describe("진행 제목과 Name: 줄에 쓰는 이름. 40자 안"),
  description: z.string().max(200).optional().describe("같은 캐릭터의 표식. 없으면 생략"),
  style: z.string().max(60).optional().describe("그림 스타일. 생략하면 pixel art"),
  quality: z.enum(["standard", "pro"]).optional().describe("standard(기본) 또는 pro"),
  loop: z.boolean().optional().describe("대기·걷기·달리기처럼 반복하는 동작이면 true"),
  prompt: z.string().max(4000).optional().describe("넣으면 서버가 만드는 문장을 통째로 대체합니다"),
};

function copyResult(fromFolder: string, toDir: string): string[] {
  const src = path.join(genDir, fromFolder);
  const files: string[] = [];
  const copy = (rel: string) => {
    const from = path.join(src, rel);
    if (!existsSync(from)) return;
    mkdirSync(path.dirname(path.join(toDir, rel)), { recursive: true });
    copyFileSync(from, path.join(toDir, rel));
    files.push(rel.replace(/\\/g, "/"));
  };
  const spritesDir = path.join(src, "sprites");
  if (existsSync(spritesDir)) for (const f of readdirSync(spritesDir).filter((n) => n.endsWith(".png")).sort()) copy(path.join("sprites", f));
  copy("generated.mp4");
  copy("prompt.txt");
  return files;
}

server.registerTool(
  "generate_sprite",
  {
    title: "문장으로 8칸 스프라이트 만들기",
    description:
      "기준 그림과 동작 문장으로 fal Kling 영상을 만들고 8칸 스프라이트와 시트로 자릅니다. 돈이 듭니다 (도구 문서 기준 3초 스탠다드 약 $0.25, 프로 약 $0.34). " +
      "옆모습, 오른쪽을 봄, 기준 그림의 배경을 유지합니다. 끝날 때까지 몇 분 걸리고, 시작한 뒤에는 취소해도 생성이 멈추지 않습니다.",
    inputSchema: generateShape,
  },
  (args, extra) =>
    runJob({ tool: "generate_sprite", args, extra: extra as unknown as Extra, paid: true, schema: z.object(generateShape) }, async (job) => {
      // 여기까지 왔으면 사람이 승인한 호출입니다. 돈이 나가기 전에 확인할 것을 먼저 봅니다.
      const apiKey = readFalKey(envPath);
      if (!apiKey) throw new PluginError("missing_key", "FAL_KEY가 없습니다. 허브 설정이나 SpriteGen/.env에 넣어 주세요.");
      if (!existsSync(characterPath)) throw new PluginError("bad_input", "기준 그림이 없습니다. set_character로 먼저 올려 주세요.");
      if (readLive()) throw new PluginError("busy", "다른 생성이 진행 중입니다. 끝난 뒤에 다시 해 주세요.");

      const label = args.name?.replace(/\s+/g, " ").trim() ?? "";
      setLive("요청을 확인했습니다", `문장참고 · ${label || args.motion}`);
      await job.progress(0, 3, "영상을 만드는 중입니다 (몇 분 걸립니다)");
      let folder = "";
      try {
        const generated = await generateFalClip({
          apiKey,
          description: args.description?.trim() ?? "",
          style: args.style?.trim() || "pixel art",
          motion: args.motion,
          action: args.action.trim(),
          quality: args.quality === "pro" ? "pro" : "standard",
          loop: args.loop === true,
          label,
          prompt: args.prompt?.replace(/\r\n/g, "\n").trim() ?? "",
        });
        folder = generated.folder;
        await job.progress(2, 3, "칸을 나누고 있습니다");
        setLive("칸을 나누고 영상 위치 그대로 자르고 있습니다");
        try {
          await spriteFromVideo(generated.filePath, 8);
        } catch (error) {
          const reason = error instanceof Error ? error.message : "칸 맞추기에 실패했습니다.";
          throw new PluginError("internal", `영상은 .gen/${folder}에 저장됐습니다. 다시 생성하지 말고 웹 화면에서 있는 영상으로 스프라이트를 만들어 주세요. ${reason}`, false);
        }
        const files = copyResult(folder, job.dir);
        await job.progress(3, 3, "끝났습니다");
        return {
          files,
          model: generated.model ?? null,
          requestId: (generated as { requestId?: string }).requestId ?? null,
          cost: { actual: null, currency: null, note: `실제 금액은 fal 사용량 화면에서 확인합니다. 원본 폴더: .gen/${folder}` },
        };
      } catch (error) {
        if (error instanceof PluginError) throw error;
        // 요청을 보낸 뒤의 실패는 돈이 나갔을 수 있습니다.
        const message = error instanceof Error ? error.message : String(error);
        throw new PluginError("upstream_failed", `${message}${folder ? ` (폴더: .gen/${folder})` : ""}`, false);
      } finally {
        clearLive();
      }
    }),
);

const transport = new StdioServerTransport();
await server.connect(transport);
process.stdin.on("close", () => process.exit(0));
log(`spritegen MCP ready (hub mode: ${HUB_MODE}, outputs: ${OUTPUT_DIR})`);
