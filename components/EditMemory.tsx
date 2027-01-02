// Correcting an entry in the family record.
//
// Anyone in the family can open this, not only whoever wrote the entry.
// Almost everything in the record was imported in one go and is filed
// under the person who ran the import, so an author-only rule would have
// left the family unable to fix the things they are the ones who
// remember. Removing an entry is still the author's alone.
//
// Two fields, because two are all that are ever wrong: the wording and
// the date. Everything else about the row -- who added it, which family
// it belongs to, whether it came off the calendar -- is pinned by a
// trigger in the database, so none of it is this screen's to send.

import React, { useEffect, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, Modal,
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView,
} from 'react-native';
import { supabase } from '@/lib/supabase';
import { parseWhen, whenFieldValue } from '@/lib/whenText';

const C = {
  card:   '#ffffff',
  ink:    '#1c1a16',
  inkMid: 'rgba(28,26,22,0.5)',
  inkDim: 'rgba(28,26,22,0.3)',
  field:  '#f5f0e8',
  border: 'rgba(28,26,22,0.1)',
  green:  '#3a6b4a',
};

export type EditableMemory = {
  id: string;
  body: string;
  happened_on: string | null;
  happened_text: string | null;
};

export default function EditMemory({
  memory, onClose, onSaved,
}: {
  memory: EditableMemory | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [body, setBody] = useState('');
  const [when, setWhen] = useState('');
  const [saving, setSaving] = useState(false);

  // Reload the fields whenever a different entry is opened, so the last
  // one's words are never sitting in the box.
  useEffect(() => {
    if (!memory) return;
    setBody(memory.body);
    setWhen(whenFieldValue(memory.happened_text, memory.happened_on));
  }, [memory?.id]);

  const save = async () => {
    if (!memory || saving) return;
    const text = body.trim();
    // The database rejects a blank one outright; say so here rather than
    // letting it come back as an error.
    if (!text) return;

    const typed = when.trim();
    const { on } = parseWhen(typed);

    setSaving(true);
    const { error } = await supabase
      .from('memories')
      .update({
        body: text,
        happened_text: typed || null,
        happened_on: on,
      })
      .eq('id', memory.id);
    setSaving(false);

    if (error) {
      Alert.alert('Could not save that', error.message);
      return;
    }
    onClose();
    await onSaved();
  };

  return (
    <Modal visible={!!memory} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.sheet}>
          <ScrollView keyboardShouldPersistTaps="handled">
            <Text style={styles.title}>Correct this entry</Text>
            <Text style={styles.note}>
              Everyone in the family can fix the record. Your name is kept
              against the change.
            </Text>

            <Text style={styles.label}>What happened</Text>
            <TextInput
              style={[styles.input, styles.body]}
              value={body}
              onChangeText={setBody}
              multiline
              textAlignVertical="top"
              placeholder="What happened"
              placeholderTextColor={C.inkDim}
            />

            <Text style={styles.label}>When</Text>
            <TextInput
              style={styles.input}
              value={when}
              onChangeText={setWhen}
              placeholder="March 22, 1979"
              placeholderTextColor={C.inkDim}
              autoCapitalize="words"
            />
            <Text style={styles.hint}>
              A full date is kept exactly. Anything looser — “March 1979”,
              “the summer we moved” — is kept in your own words.
            </Text>

            <View style={styles.actions}>
              <TouchableOpacity style={styles.cancel} onPress={onClose} disabled={saving}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.save, (!body.trim() || saving) && styles.saveOff]}
                onPress={save}
                disabled={!body.trim() || saving}>
                {saving
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <Text style={styles.saveText}>Save</Text>}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop:   { flex: 1, backgroundColor: 'rgba(12,11,9,0.45)', justifyContent: 'flex-end' },
  sheet:      { backgroundColor: C.card, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 22, paddingBottom: 34, maxHeight: '88%' },
  title:      { fontSize: 19, fontWeight: '800', color: C.ink, letterSpacing: -0.3 },
  note:       { fontSize: 13, color: C.inkMid, lineHeight: 18, marginTop: 6 },

  label:      { fontSize: 11, fontWeight: '700', color: C.inkMid, textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 20, marginBottom: 8 },
  input:      { backgroundColor: C.field, borderRadius: 14, borderWidth: 1, borderColor: C.border, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: C.ink },
  body:       { minHeight: 120, lineHeight: 21 },
  hint:       { fontSize: 12, color: C.inkDim, lineHeight: 17, marginTop: 8 },

  actions:    { flexDirection: 'row', gap: 10, marginTop: 24 },
  cancel:     { flex: 1, paddingVertical: 14, borderRadius: 99, borderWidth: 1, borderColor: C.border, alignItems: 'center' },
  cancelText: { fontSize: 15, fontWeight: '700', color: C.inkMid },
  save:       { flex: 1.4, paddingVertical: 14, borderRadius: 99, backgroundColor: C.green, alignItems: 'center' },
  saveOff:    { opacity: 0.4 },
  saveText:   { fontSize: 15, fontWeight: '700', color: '#fff' },
});
