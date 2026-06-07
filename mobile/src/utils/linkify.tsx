import { Fragment, type ReactNode } from "react";
import { Alert, Linking, type StyleProp, type TextStyle } from "react-native";
import { Text } from "react-native";

const URL_REGEX = /\b((?:https?:\/\/|www\.)[^\s<>()]+[^\s<>().,!?])/gi;

export function ensureProtocol(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  return `https://${url}`;
}

export async function openUrl(url: string): Promise<void> {
  const target = ensureProtocol(url);
  try {
    const supported = await Linking.canOpenURL(target);
    if (!supported) {
      Alert.alert("Bağlantı açılamadı", target);
      return;
    }
    await Linking.openURL(target);
  } catch {
    Alert.alert("Bağlantı açılamadı", target);
  }
}

export function linkifyText(text: string, linkStyle?: StyleProp<TextStyle>): ReactNode[] {
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  URL_REGEX.lastIndex = 0;
  let key = 0;

  while ((match = URL_REGEX.exec(text)) !== null) {
    const url = match[0];
    const start = match.index;
    if (start > lastIndex) {
      parts.push(<Fragment key={`t-${key++}`}>{text.slice(lastIndex, start)}</Fragment>);
    }
    parts.push(
      <Text key={`l-${key++}`} style={linkStyle} onPress={() => openUrl(url)} suppressHighlighting>
        {url}
      </Text>,
    );
    lastIndex = start + url.length;
  }
  if (lastIndex < text.length) {
    parts.push(<Fragment key={`t-${key++}`}>{text.slice(lastIndex)}</Fragment>);
  }
  return parts.length > 0 ? parts : [text];
}
