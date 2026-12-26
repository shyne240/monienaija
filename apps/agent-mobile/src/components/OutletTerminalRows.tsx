import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { theme } from '../theme';
import { statusWord } from './Kit';
import type { AgentOutlet, AgentTerminal } from '../services/agent-api';

const { brand } = theme;

/**
 * Read-only outlet and terminal rows, extracted from AccountScreen so the Account page and the
 * approved A083 "Outlets & terminals" sub-screen render them from one implementation.
 *
 * Read-only is not incidental: the frame's footnote is "Read-only existing capability. No create
 * route invented." There is no add/edit/delete affordance here and there must not be one — the API
 * exposes no such route, and a button that cannot work is worse than no button.
 */
export const OutletRow: React.FC<{ outlet: AgentOutlet; last: boolean }> = ({ outlet, last }) => (
  <View style={[styles.listRow, last && styles.listRowLast]} testID={`outlet-${outlet.id}`}>
    <View style={styles.listRowText}>
      <Text style={styles.listRowTitle}>{outlet.displayName || outlet.name}</Text>
      <Text style={styles.listRowMeta}>
        {[outlet.addressLine, outlet.city, outlet.state].filter(Boolean).join(', ') || outlet.code}
      </Text>
    </View>
    <Text style={styles.listRowStatus}>{statusWord(outlet.status)}</Text>
  </View>
);

export const TerminalRow: React.FC<{
  terminal: AgentTerminal;
  outletName: string | null;
  last: boolean;
}> = ({ terminal, outletName, last }) => (
  <View style={[styles.listRow, last && styles.listRowLast]} testID={`terminal-${terminal.id}`}>
    <View style={styles.listRowText}>
      <Text style={styles.listRowTitle}>{terminal.label || terminal.code || 'POS machine'}</Text>
      <Text style={styles.listRowMeta}>
        {[terminal.code, outletName].filter(Boolean).join(' · ')}
        {terminal.serialNumber ? `\nS/N ${terminal.serialNumber}` : ''}
      </Text>
    </View>
    <Text style={styles.listRowStatus}>{statusWord(terminal.status)}</Text>
  </View>
);

const styles = StyleSheet.create({
  listRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: brand.border.base,
  },
  listRowLast: { borderBottomWidth: 0 },
  listRowText: { flex: 1, gap: 2 },
  listRowTitle: { color: brand.ink.body, fontSize: 14, fontWeight: '600' },
  listRowMeta: { color: brand.ink.muted, fontSize: 12, lineHeight: 17 },
  listRowStatus: { color: brand.ink.muted, fontSize: 12, fontWeight: '600', marginLeft: 8 },
});
