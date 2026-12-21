import React, {useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {RouteProp} from '@react-navigation/native';
import type {
  AppRole,
  PatientDetailsDraft,
  ScreeningSegment,
  SubmissionRecord,
} from '../../types/app';
import {
  createSubmission,
  updateSubmission,
} from '../../services/v4WorkflowService';
import {
  getSegmentMeta,
  normalizeSegmentKey,
  SCREENING_SEGMENTS,
  V4_COLORS,
} from '../../theme/v4Theme';

type Props = {
  navigation: NativeStackNavigationProp<any>;
  route: RouteProp<any, 'PatientDetailsForm'>;
};

const COMORBIDITY_OPTIONS = [
  'Diabetes Type 1',
  'Diabetes Type 2',
  'Hypertension',
  'Heart Disease',
  'Kidney Disease',
  'Neuropathy',
  'Other',
];

export default function PatientDetailsForm({navigation, route}: Props) {
  const params = (route.params || {}) as {
    role?: AppRole;
    isFollowup?: boolean;
    patientId?: string;
    editMode?: boolean;
    existingSubmission?: SubmissionRecord;
  };
  const role: AppRole = params.role || 'field_worker';
  const existing = params.existingSubmission;
  const editMode = Boolean(params.editMode && existing);

  const [segment, setSegment] = useState<ScreeningSegment>(
    normalizeSegmentKey(existing?.segment),
  );
  const [segPickerOpen, setSegPickerOpen] = useState(false);

  const [patientName, setPatientName] = useState(
    existing?.patient_name || '',
  );
  const [age, setAge] = useState(
    existing?.patient_age != null ? String(existing.patient_age) : '',
  );
  const [weightKg, setWeightKg] = useState(
    existing?.patient_weight_kg != null
      ? String(existing.patient_weight_kg)
      : '',
  );
  const [bpSystolic, setBpSystolic] = useState(
    (existing?.bp_systolic ?? existing?.patient_bp_systolic) != null
      ? String(existing?.bp_systolic ?? existing?.patient_bp_systolic)
      : '',
  );
  const [bpDiastolic, setBpDiastolic] = useState(
    (existing?.bp_diastolic ?? existing?.patient_bp_diastolic) != null
      ? String(existing?.bp_diastolic ?? existing?.patient_bp_diastolic)
      : '',
  );
  const [bloodSugar, setBloodSugar] = useState(
    (existing?.blood_sugar ?? existing?.patient_blood_sugar) != null
      ? String(existing?.blood_sugar ?? existing?.patient_blood_sugar)
      : '',
  );
  const [district, setDistrict] = useState(
    existing?.district || 'Paschim Medinipur',
  );
  const existingComorbidities = Array.isArray(existing?.patient_comorbidities)
    ? existing.patient_comorbidities
    : Array.isArray(existing?.comorbidities)
    ? existing.comorbidities
    : [];
  const customExistingCom = existingComorbidities.filter(
    c => !COMORBIDITY_OPTIONS.includes(c),
  );
  const [comorbidities, setComorbidities] = useState<string[]>(
    existingComorbidities.length > 0
      ? [
          ...existingComorbidities.filter(c => COMORBIDITY_OPTIONS.includes(c)),
          ...(customExistingCom.length > 0 ? ['Other'] : []),
        ]
      : ['Diabetes Type 2'],
  );
  const [otherComorbidityText, setOtherComorbidityText] = useState(
    customExistingCom.join(', '),
  );
  const [isFollowup, setIsFollowup] = useState(
    Boolean(params.isFollowup ?? existing?.is_followup),
  );
  const [patientId, setPatientId] = useState(
    params.patientId || existing?.patient_id || '',
  );
  const [busy, setBusy] = useState(false);

  const segMeta = getSegmentMeta(segment);

  const toggleComorbidity = (item: string) => {
    setComorbidities(prev =>
      prev.includes(item) ? prev.filter(x => x !== item) : [...prev, item],
    );
  };

  const handleNext = async () => {
    const ageNum = parseInt(age.trim(), 10);
    const weightNum = parseFloat(weightKg.trim());
    const sysNum = parseInt(bpSystolic.trim(), 10);
    const diaNum = parseInt(bpDiastolic.trim(), 10);
    const sugarNum = parseFloat(bloodSugar.trim());

    if (!Number.isFinite(ageNum) || ageNum <= 0 || ageNum > 120) {
      Alert.alert('Invalid Age', 'Enter a valid patient age (1–120 years).');
      return;
    }
    if (!Number.isFinite(weightNum) || weightNum <= 0 || weightNum > 300) {
      Alert.alert('Invalid Weight', 'Enter patient weight in kg.');
      return;
    }
    if (
      !Number.isFinite(sysNum) ||
      !Number.isFinite(diaNum) ||
      sysNum < 50 ||
      diaNum < 30
    ) {
      Alert.alert(
        'Invalid Blood Pressure',
        'Enter valid Systolic and Diastolic BP values.',
      );
      return;
    }
    if (!Number.isFinite(sugarNum) || sugarNum <= 0) {
      Alert.alert('Invalid Blood Sugar', 'Enter blood sugar in mg/dL.');
      return;
    }
    if (isFollowup && !patientId.trim()) {
      Alert.alert(
        'Patient ID Required',
        'Enter the existing Patient ID for a follow-up visit.',
      );
      return;
    }

    const baseComorbidities = comorbidities.filter(c => c !== 'Other');
    const customCom =
      comorbidities.includes('Other') && otherComorbidityText.trim()
        ? otherComorbidityText
            .split(',')
            .map(s => s.trim())
            .filter(Boolean)
        : [];
    const mergedComorbidities = Array.from(
      new Set([...baseComorbidities, ...customCom]),
    );

    const details: PatientDetailsDraft = {
      segment,
      patientName: patientName.trim() || 'Unnamed Patient',
      patientId: isFollowup || editMode ? patientId.trim() : undefined,
      age: ageNum,
      weightKg: weightNum,
      bpSystolic: sysNum,
      bpDiastolic: diaNum,
      bloodSugar: sugarNum,
      district: district.trim() || undefined,
      comorbidities: mergedComorbidities,
      isFollowup,
    };

    setBusy(true);
    try {
      const sub =
        editMode && existing
          ? await updateSubmission(existing.submission_id, {
              segment,
              patient_name: details.patientName,
              patient_age: details.age,
              patient_weight_kg: details.weightKg,
              bp_systolic: details.bpSystolic,
              bp_diastolic: details.bpDiastolic,
              blood_sugar: details.bloodSugar,
              comorbidities: details.comorbidities,
              district: details.district,
            })
          : await createSubmission(details);

      navigation.navigate('ThreePhotoCapture', {
        role,
        submissionId: sub.submission_id,
        patientId: sub.patient_id,
        patientDetails: {
          ...details,
          patientId: sub.patient_id,
        },
        editMode,
        existingSubmission: sub,
      });
    } catch (err: any) {
      Alert.alert(
        'Could Not Save Patient Record',
        err?.message || 'Check your network connection and backend server.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor={V4_COLORS.bg} />
      <KeyboardAvoidingView
        style={{flex: 1}}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.scroll}>
          <View style={styles.headerRow}>
            <TouchableOpacity onPress={() => navigation.goBack()}>
              <Text style={styles.backText}>← Back</Text>
            </TouchableOpacity>
            <Text style={styles.stepPill}>
              {editMode ? 'Edit Submission' : 'Step 1 · Segment & Vitals'}
            </Text>
          </View>

          <Text style={styles.title}>
            {editMode ? 'Edit Patient Record' : 'Patient Details'}
          </Text>
          <Text style={styles.sub}>
            Select the screening segment first ({segMeta.photoCount} photos
            required), then record patient vitals.
          </Text>

          {/* Screening Segment Selector Card */}
          <View style={styles.segmentCard}>
            <Text style={styles.segmentTitle}>
              A. Select Screening Segment * ({segMeta.photoCount} Photos)
            </Text>
            <TouchableOpacity
              style={styles.dropdownBtn}
              onPress={() => setSegPickerOpen(true)}>
              <View style={{flex: 1}}>
                <Text style={styles.dropdownVal}>{segMeta.label}</Text>
                <Text style={styles.dropdownHint}>{segMeta.description}</Text>
              </View>
              <Text style={styles.dropdownArrow}>▼</Text>
            </TouchableOpacity>
            {segMeta.photoCount === 6 && (
              <Text style={styles.sixPhotoNote}>
                📸 6 Photos Required: 3 Eye photos (1–3) + 3 Hand/Palm photos (4–6)
              </Text>
            )}
          </View>

          <View style={styles.card}>
            <View style={styles.switchRow}>
              <View style={{flex: 1}}>
                <Text style={styles.switchTitle}>Follow-up Visit?</Text>
                <Text style={styles.switchHint}>
                  Use the same Patient ID for follow-up visit tracking.
                </Text>
              </View>
              <Switch
                value={isFollowup}
                onValueChange={setIsFollowup}
                trackColor={{false: '#334155', true: V4_COLORS.primary}}
                thumbColor="#F8FAFC"
              />
            </View>

            {isFollowup && (
              <View style={styles.field}>
                <Text style={styles.label}>Existing Patient ID *</Text>
                <TextInput
                  value={patientId}
                  onChangeText={setPatientId}
                  autoCapitalize="characters"
                  placeholder="e.g. PAT_KGP_01 or PT-XXXX"
                  placeholderTextColor="rgba(148,163,184,0.75)"
                  style={styles.input}
                />
              </View>
            )}

            <View style={styles.field}>
              <Text style={styles.label}>Patient Name</Text>
              <TextInput
                value={patientName}
                onChangeText={setPatientName}
                placeholder="Full name"
                placeholderTextColor="rgba(148,163,184,0.75)"
                style={styles.input}
              />
            </View>

            <View style={styles.rowTwo}>
              <View style={[styles.field, {flex: 1}]}>
                <Text style={styles.label}>Age (years) *</Text>
                <TextInput
                  value={age}
                  onChangeText={setAge}
                  keyboardType="number-pad"
                  placeholder="e.g. 56"
                  placeholderTextColor="rgba(148,163,184,0.75)"
                  style={styles.input}
                />
              </View>
              <View style={[styles.field, {flex: 1}]}>
                <Text style={styles.label}>Weight (kg) *</Text>
                <TextInput
                  value={weightKg}
                  onChangeText={setWeightKg}
                  keyboardType="decimal-pad"
                  placeholder="e.g. 68"
                  placeholderTextColor="rgba(148,163,184,0.75)"
                  style={styles.input}
                />
              </View>
            </View>

            <View style={styles.rowTwo}>
              <View style={[styles.field, {flex: 1}]}>
                <Text style={styles.label}>BP Systolic (mmHg) *</Text>
                <TextInput
                  value={bpSystolic}
                  onChangeText={setBpSystolic}
                  keyboardType="number-pad"
                  placeholder="130"
                  placeholderTextColor="rgba(148,163,184,0.75)"
                  style={styles.input}
                />
              </View>
              <View style={[styles.field, {flex: 1}]}>
                <Text style={styles.label}>BP Diastolic (mmHg) *</Text>
                <TextInput
                  value={bpDiastolic}
                  onChangeText={setBpDiastolic}
                  keyboardType="number-pad"
                  placeholder="84"
                  placeholderTextColor="rgba(148,163,184,0.75)"
                  style={styles.input}
                />
              </View>
            </View>

            <View style={styles.rowTwo}>
              <View style={[styles.field, {flex: 1}]}>
                <Text style={styles.label}>Blood Sugar (mg/dL) *</Text>
                <TextInput
                  value={bloodSugar}
                  onChangeText={setBloodSugar}
                  keyboardType="decimal-pad"
                  placeholder="e.g. 185"
                  placeholderTextColor="rgba(148,163,184,0.75)"
                  style={styles.input}
                />
              </View>
              <View style={[styles.field, {flex: 1}]}>
                <Text style={styles.label}>District / Village</Text>
                <TextInput
                  value={district}
                  onChangeText={setDistrict}
                  placeholder="Optional"
                  placeholderTextColor="rgba(148,163,184,0.75)"
                  style={styles.input}
                />
              </View>
            </View>

            <Text style={[styles.label, {marginTop: 4}]}>Comorbidities</Text>
            <View style={styles.chipsWrap}>
              {COMORBIDITY_OPTIONS.map(item => {
                const selected = comorbidities.includes(item);
                return (
                  <TouchableOpacity
                    key={item}
                    style={[styles.chip, selected && styles.chipSelected]}
                    onPress={() => toggleComorbidity(item)}>
                    <Text
                      style={[
                        styles.chipText,
                        selected && styles.chipTextSelected,
                      ]}>
                      {selected ? `✓ ${item}` : item}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            {comorbidities.includes('Other') && (
              <TextInput
                value={otherComorbidityText}
                onChangeText={setOtherComorbidityText}
                placeholder="Write other comorbidities (comma-separated, e.g. Thyroid, Asthma)"
                placeholderTextColor="rgba(148,163,184,0.75)"
                style={[styles.input, {marginTop: 10}]}
              />
            )}
          </View>

          <TouchableOpacity
            activeOpacity={0.9}
            disabled={busy}
            style={[styles.primaryBtn, busy && {opacity: 0.6}]}
            onPress={handleNext}>
            {busy ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.primaryBtnText}>
                Next: Capture {segMeta.photoCount} Photos
                {segMeta.photoCount === 6 ? ' (3 Eye + 3 Hand)' : ''} →
              </Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Screening Segment Picker Modal */}
      <Modal
        visible={segPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setSegPickerOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Select Screening Segment</Text>
            <Text style={styles.modalSub}>
              Choose the category before capturing photos:
            </Text>
            <ScrollView style={{maxHeight: 340}}>
              {SCREENING_SEGMENTS.map(item => {
                const active = item.id === segment;
                return (
                  <TouchableOpacity
                    key={item.id}
                    style={[styles.segOpt, active && styles.segOptActive]}
                    onPress={() => {
                      setSegment(item.id);
                      setSegPickerOpen(false);
                    }}>
                    <View style={styles.segOptTop}>
                      <Text style={styles.segOptLabel}>
                        {active ? '✓ ' : ''}
                        {item.label}
                      </Text>
                      <Text style={styles.segOptBadge}>
                        {item.photoCount} Photos
                      </Text>
                    </View>
                    <Text style={styles.segOptDesc}>{item.description}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={() => setSegPickerOpen(false)}>
              <Text style={styles.modalCloseText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {flex: 1, backgroundColor: V4_COLORS.bg},
  scroll: {padding: 18, paddingBottom: 40},
  segmentCard: {
    backgroundColor: 'rgba(37, 99, 235, 0.12)',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.45)',
    padding: 14,
    marginBottom: 14,
  },
  segmentTitle: {
    color: '#93C5FD',
    fontSize: 12,
    fontWeight: '900',
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  dropdownBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: V4_COLORS.inputBg,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  dropdownVal: {color: V4_COLORS.text, fontSize: 15, fontWeight: '900'},
  dropdownHint: {color: V4_COLORS.mutedText, fontSize: 11, marginTop: 2},
  dropdownArrow: {color: '#93C5FD', fontSize: 14, fontWeight: '900'},
  sixPhotoNote: {
    marginTop: 8,
    color: '#FDE68A',
    fontSize: 12,
    fontWeight: '800',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    justifyContent: 'center',
    padding: 18,
  },
  modalCard: {
    backgroundColor: V4_COLORS.cardSolid,
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
  },
  modalTitle: {color: V4_COLORS.text, fontSize: 18, fontWeight: '900'},
  modalSub: {
    color: V4_COLORS.mutedText,
    fontSize: 12,
    marginTop: 4,
    marginBottom: 12,
  },
  segOpt: {
    backgroundColor: V4_COLORS.inputBg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
    padding: 12,
    marginBottom: 8,
  },
  segOptActive: {
    borderColor: V4_COLORS.primary,
    backgroundColor: 'rgba(37, 99, 235, 0.22)',
  },
  segOptTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  segOptLabel: {color: V4_COLORS.text, fontWeight: '900', fontSize: 14},
  segOptBadge: {
    color: '#FDE68A',
    fontWeight: '800',
    fontSize: 11,
  },
  segOptDesc: {color: V4_COLORS.mutedText, fontSize: 11, marginTop: 3},
  modalCloseBtn: {
    marginTop: 10,
    backgroundColor: '#334155',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  modalCloseText: {color: '#FFFFFF', fontWeight: '800', fontSize: 13},
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  backText: {color: '#93C5FD', fontSize: 15, fontWeight: '800'},
  stepPill: {
    backgroundColor: 'rgba(37, 99, 235, 0.2)',
    color: '#93C5FD',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    fontSize: 12,
    fontWeight: '800',
  },
  title: {fontSize: 24, fontWeight: '900', color: V4_COLORS.text},
  sub: {
    marginTop: 6,
    fontSize: 13,
    color: V4_COLORS.mutedText,
    marginBottom: 16,
    lineHeight: 19,
  },
  card: {
    backgroundColor: V4_COLORS.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
    padding: 16,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 14,
    marginBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(148,163,184,0.15)',
    gap: 10,
  },
  switchTitle: {fontSize: 15, fontWeight: '800', color: V4_COLORS.text},
  switchHint: {fontSize: 12, color: V4_COLORS.mutedText, marginTop: 2},
  field: {marginBottom: 12},
  rowTwo: {flexDirection: 'row', gap: 10},
  label: {
    fontSize: 12,
    fontWeight: '700',
    color: V4_COLORS.mutedText,
    marginBottom: 6,
  },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
    backgroundColor: V4_COLORS.inputBg,
    paddingHorizontal: 12,
    paddingVertical: 11,
    color: V4_COLORS.text,
    fontSize: 15,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
    backgroundColor: V4_COLORS.chipBg,
  },
  chipSelected: {
    backgroundColor: 'rgba(37, 99, 235, 0.28)',
    borderColor: V4_COLORS.primary,
  },
  chipText: {color: V4_COLORS.mutedText, fontSize: 12, fontWeight: '700'},
  chipTextSelected: {color: '#FFFFFF'},
  primaryBtn: {
    marginTop: 18,
    backgroundColor: V4_COLORS.primary,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
  },
  primaryBtnText: {color: '#FFFFFF', fontWeight: '900', fontSize: 16},
});
