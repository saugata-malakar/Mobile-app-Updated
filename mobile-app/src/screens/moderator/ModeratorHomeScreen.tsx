import React, {useCallback, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {CommonActions, useFocusEffect} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {
  ModeratorFieldWorkerItem,
  SubmissionRecord,
  UserProfile,
} from '../../types/app';
import {getAuthSession, logoutV4} from '../../services/authService';
import {
  approveModeratorEditRequest,
  getModeratorEditRequests,
  getModeratorFieldWorkers,
  getModeratorQueue,
  getMyPayments,
  rejectModeratorEditRequest,
} from '../../services/v4WorkflowService';
import {formatShortDate, statusBadgeInfo, V4_COLORS} from '../../theme/v4Theme';

type Props = {
  navigation: NativeStackNavigationProp<any>;
};

export default function ModeratorHomeScreen({navigation}: Props) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [tab, setTab] = useState<'pending' | 'edits' | 'workers' | 'history'>(
    'pending',
  );
  const [queue, setQueue] = useState<SubmissionRecord[]>([]);
  const [editRequests, setEditRequests] = useState<SubmissionRecord[]>([]);
  const [fieldWorkers, setFieldWorkers] = useState<ModeratorFieldWorkerItem[]>(
    [],
  );
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>('');
  const [reviewCount, setReviewCount] = useState(0);
  const [totalEarned, setTotalEarned] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async () => {
    const session = await getAuthSession();
    setUser(session?.user || null);
    try {
      const queueStatus = tab === 'history' ? 'all' : 'ai_reviewed';
      const [items, edits, workers, payData] = await Promise.all([
        getModeratorQueue(queueStatus, selectedWorkerId || undefined).catch(
          () => [],
        ),
        getModeratorEditRequests('pending').catch(() => []),
        getModeratorFieldWorkers().catch(() => []),
        getMyPayments().catch(() => ({
          payments: [],
          total_earned: 0,
          total_pending: 0,
        })),
      ]);
      setQueue(items);
      setEditRequests(edits);
      setFieldWorkers(workers);
      setReviewCount((payData.payments || []).length);
      setTotalEarned(Number(payData.total_earned || 0));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [tab, selectedWorkerId]);

  const handleEditDecision = async (
    item: SubmissionRecord,
    decision: 'approve' | 'reject',
  ) => {
    try {
      if (decision === 'approve') {
        await approveModeratorEditRequest(item.submission_id);
        Alert.alert(
          'Edit Unlocked ✓',
          `${item.submitted_by_name || 'Field Worker'} can now edit & resubmit ${item.patient_name || item.submission_id}.`,
        );
      } else {
        await rejectModeratorEditRequest(item.submission_id);
        Alert.alert(
          'Edit Declined',
          `Edit request declined for ${item.submission_id}.`,
        );
      }
      loadData();
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Could not process edit request.');
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadData();
      const timer = setInterval(() => {
        loadData();
      }, 10000);
      return () => clearInterval(timer);
    }, [loadData]),
  );

  const handleLogout = async () => {
    await logoutV4();
    navigation.dispatch(
      CommonActions.reset({index: 0, routes: [{name: 'PortalLogin'}]}),
    );
  };

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor={V4_COLORS.bg} />
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadData();
            }}
            tintColor="#FFFFFF"
          />
        }>
        <View style={styles.topBar}>
          <View style={{flex: 1}}>
            <Text style={styles.kicker}>QUALITY REVIEW</Text>
            <Text style={styles.title}>Moderator Dashboard</Text>
            {user?.fullName ? (
              <Text style={styles.subName}>Signed in as {user.fullName}</Text>
            ) : null}
          </View>
          <View style={styles.topActions}>
            <TouchableOpacity
              style={styles.profileBtn}
              onPress={() => navigation.navigate('ProfileSettings')}>
              <Text style={styles.profileBtnText}>👤 Profile</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
              <Text style={styles.logoutText}>Sign Out</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Stats Card */}
        <View style={styles.statsRow}>
          <View style={styles.statCard}>
            <Text style={styles.statLabel}>My Reviews</Text>
            <Text style={styles.statValue}>{reviewCount}</Text>
          </View>
          <View
            style={[
              styles.statCard,
              {borderColor: 'rgba(34, 197, 94, 0.45)'},
            ]}>
            <Text style={[styles.statLabel, {color: '#86EFAC'}]}>Earnings</Text>
            <Text style={styles.statValue}>₹{totalEarned.toFixed(0)}</Text>
          </View>
        </View>

        <TouchableOpacity
          activeOpacity={0.9}
          style={styles.collectBtn}
          onPress={() =>
            navigation.navigate('PatientDetailsForm', {role: 'moderator'})
          }>
          <Text style={styles.collectBtnText}>
            ➕ Add Patient / Screening Data
          </Text>
        </TouchableOpacity>

        {/* Filter Tabs */}
        <View style={styles.segment}>
          <TouchableOpacity
            style={[styles.segBtn, tab === 'pending' && styles.segActive]}
            onPress={() => setTab('pending')}>
            <Text
              style={[
                styles.segText,
                tab === 'pending' && styles.segTextActive,
              ]}>
              Queue
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.segBtn, tab === 'edits' && styles.segActive]}
            onPress={() => setTab('edits')}>
            <Text
              style={[styles.segText, tab === 'edits' && styles.segTextActive]}>
              Edit Req ({editRequests.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.segBtn, tab === 'workers' && styles.segActive]}
            onPress={() => setTab('workers')}>
            <Text
              style={[
                styles.segText,
                tab === 'workers' && styles.segTextActive,
              ]}>
              Workers ({fieldWorkers.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.segBtn, tab === 'history' && styles.segActive]}
            onPress={() => setTab('history')}>
            <Text
              style={[
                styles.segText,
                tab === 'history' && styles.segTextActive,
              ]}>
              History
            </Text>
          </TouchableOpacity>
        </View>

        {selectedWorkerId ? (
          <View style={styles.workerFilterBar}>
            <Text style={styles.workerFilterText}>
              Filtered by:{' '}
              {fieldWorkers.find(w => w.user_id === selectedWorkerId)
                ?.full_name || selectedWorkerId}
            </Text>
            <TouchableOpacity onPress={() => setSelectedWorkerId('')}>
              <Text style={styles.workerFilterClear}>Show All Workers ✕</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {loading ? (
          <ActivityIndicator color="#F59E0B" style={{marginTop: 24}} />
        ) : tab === 'edits' ? (
          editRequests.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyText}>
                No pending Field Worker edit requests right now.
              </Text>
            </View>
          ) : (
            editRequests.map(item => (
              <View key={item.submission_id} style={styles.card}>
                <View style={styles.cardTop}>
                  <View style={{flex: 1}}>
                    <Text style={styles.patientName}>
                      {item.patient_name || 'Patient'} · {item.patient_id}
                    </Text>
                    <Text style={styles.collectorLine}>
                      {item.submitted_by_name || 'Field Worker'} (
                      {item.worker_type || 'ASHA'}) ·{' '}
                      {(item.segment || 'foot_ulcer')
                        .toUpperCase()
                        .replace('_', ' ')}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.badge,
                      {backgroundColor: 'rgba(245, 158, 11, 0.22)'},
                    ]}>
                    <Text style={[styles.badgeText, {color: '#FDE68A'}]}>
                      Edit Req
                    </Text>
                  </View>
                </View>
                <Text style={[styles.collectorLine, {color: '#FDE68A', marginTop: 6}]}>
                  Reason: {item.edit_request_reason || 'Correction needed'}
                </Text>
                <View style={{flexDirection: 'row', gap: 8, marginTop: 10}}>
                  <TouchableOpacity
                    style={{
                      flex: 1,
                      backgroundColor: 'rgba(34, 197, 94, 0.24)',
                      borderRadius: 9,
                      paddingVertical: 9,
                      alignItems: 'center',
                    }}
                    onPress={() => handleEditDecision(item, 'approve')}>
                    <Text
                      style={{
                        color: '#86EFAC',
                        fontWeight: '800',
                        fontSize: 12,
                      }}>
                      ✓ Unlock Edit
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={{
                      flex: 1,
                      backgroundColor: 'rgba(239, 68, 68, 0.22)',
                      borderRadius: 9,
                      paddingVertical: 9,
                      alignItems: 'center',
                    }}
                    onPress={() => handleEditDecision(item, 'reject')}>
                    <Text
                      style={{
                        color: '#FCA5A5',
                        fontWeight: '800',
                        fontSize: 12,
                      }}>
                      ✕ Decline
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))
          )
        ) : tab === 'workers' ? (
          fieldWorkers.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyText}>
                No ASHA / ICDS / CHO workers are registered under you yet. When
                a field worker selects your name at registration, they appear
                here automatically.
              </Text>
            </View>
          ) : (
            fieldWorkers.map(fw => (
              <TouchableOpacity
                key={fw.user_id}
                activeOpacity={0.86}
                style={styles.card}
                onPress={() => {
                  setSelectedWorkerId(fw.user_id);
                  setTab('pending');
                }}>
                <View style={styles.cardTop}>
                  <View style={{flex: 1}}>
                    <Text style={styles.patientName}>
                      {fw.full_name || fw.username || 'Field Worker'}
                    </Text>
                    <Text style={styles.collectorLine}>
                      {fw.worker_type || 'ASHA'} · {fw.district || 'West Bengal'}{' '}
                      · {fw.worker_id || fw.user_id}
                    </Text>
                    {fw.phone ? (
                      <Text style={styles.collectorLine}>Phone: {fw.phone}</Text>
                    ) : null}
                  </View>
                  <View
                    style={[
                      styles.badge,
                      {
                        backgroundColor:
                          fw.status === 'active'
                            ? 'rgba(34, 197, 94, 0.2)'
                            : 'rgba(245, 158, 11, 0.22)',
                      },
                    ]}>
                    <Text
                      style={[
                        styles.badgeText,
                        {
                          color:
                            fw.status === 'active' ? '#86EFAC' : '#FDE68A',
                          textTransform: 'uppercase',
                        },
                      ]}>
                      {fw.status || 'active'}
                    </Text>
                  </View>
                </View>
                <View style={styles.cardFooter}>
                  <Text style={styles.timeText}>
                    Pending: {fw.pending_moderator_count ?? 0} · Approved:{' '}
                    {fw.approved_count ?? 0} · Total: {fw.total_submissions ?? 0}
                  </Text>
                  <Text style={styles.reviewCta}>View Submissions →</Text>
                </View>
              </TouchableOpacity>
            ))
          )
        ) : queue.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>
              {tab === 'pending'
                ? 'No ASHA/ICDS/CHO submissions awaiting moderator review.'
                : 'No reviewed submissions found yet.'}
            </Text>
          </View>
        ) : (
          queue.map(item => {
            const badge = statusBadgeInfo(item.status);
            return (
              <TouchableOpacity
                key={item.submission_id}
                activeOpacity={0.86}
                style={styles.card}
                onPress={() =>
                  navigation.navigate('ModeratorReview', {submission: item})
                }>
                <View style={styles.cardTop}>
                  <View style={{flex: 1}}>
                    <Text style={styles.patientName}>
                      {item.patient_name || 'Patient'} · {item.patient_id}
                    </Text>
                    <Text style={styles.collectorLine}>
                      Collector: {item.submitted_by_name || 'Field Worker'} (
                      {item.worker_type || 'ASHA'})
                    </Text>
                  </View>
                  <View style={[styles.badge, {backgroundColor: badge.bg}]}>
                    <Text style={[styles.badgeText, {color: badge.color}]}>
                      {badge.label}
                    </Text>
                  </View>
                </View>
                <View style={styles.cardFooter}>
                  <Text style={styles.timeText}>
                    {formatShortDate(item.created_at)}
                  </Text>
                  <Text style={styles.reviewCta}>Inspect 3 Photos →</Text>
                </View>
              </TouchableOpacity>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {flex: 1, backgroundColor: V4_COLORS.bg},
  scroll: {padding: 18, paddingBottom: 40},
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    gap: 12,
  },
  kicker: {
    fontSize: 11,
    fontWeight: '800',
    color: '#F59E0B',
    letterSpacing: 1,
  },
  title: {fontSize: 23, fontWeight: '900', color: V4_COLORS.text, marginTop: 2},
  subName: {fontSize: 12, color: V4_COLORS.mutedText, marginTop: 2},
  topActions: {flexDirection: 'row', alignItems: 'center', gap: 8},
  profileBtn: {
    backgroundColor: 'rgba(37, 99, 235, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(96, 165, 250, 0.45)',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
  },
  profileBtnText: {color: '#93C5FD', fontWeight: '800', fontSize: 12},
  logoutBtn: {
    backgroundColor: 'rgba(239, 68, 68, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.45)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  logoutText: {color: '#FCA5A5', fontWeight: '800', fontSize: 12},
  statsRow: {flexDirection: 'row', gap: 10, marginBottom: 14},
  statCard: {
    flex: 1,
    backgroundColor: V4_COLORS.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
    padding: 14,
  },
  statLabel: {fontSize: 12, color: V4_COLORS.mutedText, fontWeight: '700'},
  statValue: {
    fontSize: 26,
    fontWeight: '900',
    color: V4_COLORS.text,
    marginTop: 4,
  },
  collectBtn: {
    backgroundColor: '#10B981',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    marginBottom: 14,
  },
  collectBtnText: {color: '#052E16', fontWeight: '900', fontSize: 13},
  segment: {
    flexDirection: 'row',
    backgroundColor: V4_COLORS.card,
    borderRadius: 12,
    padding: 4,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
  },
  segBtn: {flex: 1, paddingVertical: 9, alignItems: 'center', borderRadius: 9},
  segActive: {backgroundColor: V4_COLORS.primary},
  segText: {color: V4_COLORS.mutedText, fontWeight: '800', fontSize: 13},
  segTextActive: {color: '#FFFFFF'},
  emptyCard: {
    backgroundColor: V4_COLORS.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
    padding: 20,
  },
  emptyText: {color: V4_COLORS.mutedText, fontSize: 14},
  card: {
    backgroundColor: V4_COLORS.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
    padding: 14,
    marginBottom: 10,
  },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
    alignItems: 'flex-start',
  },
  patientName: {color: V4_COLORS.text, fontWeight: '900', fontSize: 15},
  collectorLine: {color: V4_COLORS.mutedText, fontSize: 12, marginTop: 3},
  badge: {paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8},
  badgeText: {fontSize: 11, fontWeight: '800'},
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
  },
  timeText: {color: 'rgba(148,163,184,0.85)', fontSize: 11},
  reviewCta: {color: '#FBBF24', fontWeight: '800', fontSize: 12},
  workerFilterBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.45)',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 12,
  },
  workerFilterText: {color: '#FDE68A', fontWeight: '800', fontSize: 12},
  workerFilterClear: {color: '#FCA5A5', fontWeight: '800', fontSize: 12},
});
