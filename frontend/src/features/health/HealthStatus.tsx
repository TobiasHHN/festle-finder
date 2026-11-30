import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useHealth } from './useHealth';

export function HealthStatus() {
  const { state, retry } = useHealth();

  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        Party Radar
      </Text>
      {state.kind === 'loading' && (
        <View style={styles.row}>
          <ActivityIndicator />
          <Text style={styles.text}>Lade …</Text>
        </View>
      )}
      {state.kind === 'ok' && <Text style={styles.text}>API erreichbar</Text>}
      {state.kind === 'error' && (
        <>
          <Text style={[styles.text, styles.error]}>{`API nicht erreichbar (${state.code})`}</Text>
          <Pressable accessibilityRole="button" onPress={retry} style={styles.button}>
            <Text style={styles.buttonText}>Erneut versuchen</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  title: { fontSize: 28, fontWeight: '700', textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  text: { fontSize: 16, textAlign: 'center' },
  error: { color: '#b00020' },
  button: { backgroundColor: '#1f6feb', paddingVertical: 12, paddingHorizontal: 20, borderRadius: 8 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
