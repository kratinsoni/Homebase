import Ionicons from "@expo/vector-icons/Ionicons";
import * as Clipboard from "expo-clipboard";
import { memo, type ReactNode } from "react";
import { Linking, Platform, Pressable, ScrollView, Text, View } from "react-native";

import { useToast } from "@/components/ui/Toast";
import { haptic } from "@/lib/haptics";
import { useTheme } from "@/lib/theme";

// A small Markdown renderer for assistant replies. It covers what chat models
// usually write: paragraphs, headings, lists, quotes, code, links, bold/italic.
// It also copes with half-written Markdown while a reply is streaming.

export const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

type Block =
  | { kind: "p"; text: string }
  | { kind: "h"; level: number; text: string }
  | { kind: "code"; lang: string; text: string }
  | { kind: "quote"; text: string }
  | { kind: "list"; ordered: boolean; items: { marker: string; text: string }[] }
  | { kind: "hr" };

function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];

  const flushPara = () => {
    if (para.length) blocks.push({ kind: "p", text: para.join("\n") });
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const fence = line.match(/^\s*```(\S*)/);
    if (fence) {
      flushPara();
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
      blocks.push({ kind: "code", lang: fence[1], text: code.join("\n") });
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushPara();
      blocks.push({ kind: "h", level: heading[1].length, text: heading[2] });
      continue;
    }

    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
      flushPara();
      blocks.push({ kind: "hr" });
      continue;
    }

    if (/^\s*>/.test(line)) {
      flushPara();
      const quote: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ""));
      i--;
      blocks.push({ kind: "quote", text: quote.join("\n") });
      continue;
    }

    const item = line.match(/^\s*([-*+]|\d+[.)])\s+(.*)$/);
    if (item) {
      flushPara();
      const ordered = /\d/.test(item[1]);
      const items: { marker: string; text: string }[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*([-*+]|\d+[.)])\s+(.*)$/);
        if (m && /\d/.test(m[1]) === ordered) {
          items.push({ marker: ordered ? m[1].replace(")", ".") : "•", text: m[2] });
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) {
          items[items.length - 1].text += "\n" + lines[i].trim(); // continued item
        } else break;
        i++;
      }
      i--;
      blocks.push({ kind: "list", ordered, items });
      continue;
    }

    if (!line.trim()) flushPara();
    else para.push(line);
  }
  flushPara();
  return blocks;
}

// Underscore emphasis is left out on purpose: it breaks names like snake_case and __init__
const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|~~[^~]+~~|\*[^*\s][^*]*\*)/g;

function Inline({ text, color }: { text: string; color: string }): ReactNode {
  const t = useTheme();
  const parts = text.split(INLINE);
  return parts.map((part, i) => {
    if (!part) return null;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <Text key={i} style={{ fontWeight: "700" }}>
          <Inline text={part.slice(2, -2)} color={color} />
        </Text>
      );
    }
    if (part.startsWith("~~") && part.endsWith("~~")) {
      return (
        <Text key={i} style={{ textDecorationLine: "line-through" }}>
          {part.slice(2, -2)}
        </Text>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <Text
          key={i}
          style={{ fontFamily: MONO, fontSize: 14, backgroundColor: t.elevated, color: t.dark ? "#C4B5FD" : "#5B45E4" }}
        >
          {` ${part.slice(1, -1)} `}
        </Text>
      );
    }
    const link = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (link) {
      return (
        <Text
          key={i}
          style={{ color: t.brand, textDecorationLine: "underline" }}
          onPress={() => Linking.openURL(link[2]).catch(() => {})}
        >
          {link[1]}
        </Text>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <Text key={i} style={{ fontStyle: "italic" }}>
          {part.slice(1, -1)}
        </Text>
      );
    }
    return part;
  });
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const toast = useToast();
  return (
    <View className="overflow-hidden rounded-2xl border border-line bg-[#F3F2FA] dark:border-line-dark dark:bg-[#0F0F17]">
      <View className="flex-row items-center justify-between border-b border-line px-4 py-2 dark:border-line-dark">
        <Text className="text-xs font-semibold uppercase tracking-wider text-muted dark:text-muted-dark">
          {lang || "code"}
        </Text>
        <Pressable
          hitSlop={8}
          className="flex-row items-center gap-1"
          onPress={async () => {
            await Clipboard.setStringAsync(text);
            haptic.success();
            toast("Code copied", "success");
          }}
        >
          <Ionicons name="copy-outline" size={14} color="#8E8EA6" />
          <Text className="text-xs font-medium text-muted dark:text-muted-dark">Copy</Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ padding: 14 }}>
        <Text selectable className="text-[13px] leading-5 text-ink dark:text-ink-dark" style={{ fontFamily: MONO }}>
          {text}
        </Text>
      </ScrollView>
    </View>
  );
}

const HEADING_SIZE = [0, 22, 19, 17, 16, 15, 15];

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const t = useTheme();
  const blocks = parseBlocks(text);
  const body = "text-[16px] leading-[25px] text-ink dark:text-ink-dark";

  return (
    <View style={{ gap: 12 }}>
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "p":
            return (
              <Text key={i} selectable className={body}>
                <Inline text={b.text} color={t.ink} />
              </Text>
            );
          case "h":
            return (
              <Text
                key={i}
                className="font-bold tracking-tight text-ink dark:text-ink-dark"
                style={{ fontSize: HEADING_SIZE[b.level], lineHeight: HEADING_SIZE[b.level] * 1.35, marginTop: i ? 4 : 0 }}
              >
                <Inline text={b.text} color={t.ink} />
              </Text>
            );
          case "code":
            return <CodeBlock key={i} lang={b.lang} text={b.text} />;
          case "quote":
            return (
              <View key={i} className="border-l-[3px] border-brand-300 pl-3 dark:border-brand-700">
                <Text className="text-[16px] italic leading-[25px] text-muted dark:text-muted-dark">
                  <Inline text={b.text} color={t.muted} />
                </Text>
              </View>
            );
          case "list":
            return (
              <View key={i} style={{ gap: 6 }}>
                {b.items.map((it, j) => (
                  <View key={j} className="flex-row pr-2">
                    <Text
                      className={`${body} ${b.ordered ? "font-semibold text-brand-600 dark:text-brand-400" : "text-brand-500"}`}
                      style={{ width: b.ordered ? 26 : 18 }}
                    >
                      {it.marker}
                    </Text>
                    <Text selectable className={`${body} flex-1`}>
                      <Inline text={it.text} color={t.ink} />
                    </Text>
                  </View>
                ))}
              </View>
            );
          case "hr":
            return <View key={i} className="my-1 h-px bg-line dark:bg-line-dark" />;
        }
      })}
    </View>
  );
});
