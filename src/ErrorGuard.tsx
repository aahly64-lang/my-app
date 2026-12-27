// 1.68.0: a mistake while drawing one screen used to close the whole app. Now only that screen shows a message.
import React from 'react';
import { Modal, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useAppStyles } from './appStyles';
import { useTheme } from './theme';

interface Props {
  where: string;
  /** A window (popup / full screen): the message is shown in a window of its own, only while it is open. */
  window?: { open: boolean; close?: () => void };
  /** The whole app: leaves room for the status bar. */
  whole?: boolean;
  children: React.ReactNode;
}
interface State {
  error: Error | null;
  at: string;
}

export class ErrorGuard extends React.Component<Props, State> {
  state: State = { error: null, at: '' };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(_error: Error, info: React.ErrorInfo) {
    this.setState({ at: (info.componentStack ?? '').trim().split('\n').slice(0, 3).map((l) => l.trim()).join(' < ') });
  }

  componentDidUpdate(prev: Props) {
    // closed and opened again: a fresh try
    if (this.state.error && prev.window?.open !== this.props.window?.open) this.retry();
  }

  retry = () => this.setState({ error: null, at: '' });

  render() {
    const { error, at } = this.state;
    const { window: win, where, whole } = this.props;
    if (!error) return this.props.children;
    const text = `${where}: ${String(error.message ?? error).slice(0, 300)}\n${at.slice(0, 200)}`;
    if (!win) return <Broken text={text} onRetry={this.retry} whole={whole} />;
    if (!win.open) return null;
    return (
      <Modal visible animationType="fade" onRequestClose={win.close ?? this.retry}>
        <Broken text={text} onRetry={this.retry} onClose={win.close} whole />
      </Modal>
    );
  }
}

function Broken({ text, onRetry, onClose, whole }: { text: string; onRetry: () => void; onClose?: () => void; whole?: boolean }) {
  const styles = useAppStyles();
  const c = useTheme();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingTop: whole ? 60 : 16 }}>
      <View style={styles.card}>
        <Text style={styles.subTitle}>⚠️ משהו השתבש במסך הזה</Text>
        <Text style={styles.itemSub}>
          השעונים והתזכורות ממשיכים לעבוד, והמידע שלך לא נמחק. אם זה חוזר – צלם את המסך הזה ושלח ל-Claude.
        </Text>
        <Text style={{ color: c.muted, fontSize: 12, marginVertical: 10 }} selectable>
          {text}
        </Text>
        <View style={styles.row}>
          <TouchableOpacity style={[styles.darkBtn, styles.flex1]} onPress={onRetry}>
            <Text style={[styles.whiteBtnText, styles.centerText]}>🔄 נסה שוב</Text>
          </TouchableOpacity>
          {onClose ? (
            <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={onClose}>
              <Text style={[styles.grayBtnText, styles.centerText]}>סגור</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    </ScrollView>
  );
}
