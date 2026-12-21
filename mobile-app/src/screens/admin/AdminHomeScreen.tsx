import React, {useCallback, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Modal,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {CommonActions, useFocusEffect} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {
  AdminStats,
  AdminUserItem,
  PaymentItem,
  SubmissionRecord,
  UserProfile,
} from '../../types/app';
import {getAuthSession, logoutV4} from '../../services/authService';
import {
  approveAdminUser,
  creditAdminPayment,
  getAdminLoginLogs,
  getAdminPayments,
  getAdminStats,
  getAdminSubmissions,
  getAdminUsers,
  getSubmissionDetail,
  markAdminPaymentPaid,
  overrideAdminSubmission,
  rejectAdminUser,
  resolvePhotoUri,
  updateAdminUser,
} from '../../services/v4WorkflowService';
import {formatShortDate, statusBadgeInfo, V4_COLORS} from '../../theme/v4Theme';

type Props = {
  navigation: NativeStackNavigationProp<any>;
};

type AdminTab = 'overview' | 'users' | 'submissions' | 'payments' | 'logs';

const OWNER_GMAIL = 'malakarg95@gmail.com';

export default function AdminHomeScreen({navigation}: Props) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [tab, setTab] = useState<AdminTab>('overview');
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionRecord[]>([]);
  const [payments, setPayments] = useState<PaymentItem[]>([]);
  const [loginRows, setLoginRows] = useState<Array<Record<string, any>>>([]);
  const [sheetMeta, setSheetMeta] = useState<{
    isOwnerGmail: boolean;
    googleSheetUrl: string;
  }>({isOwnerGmail: false, googleSheetUrl: ''});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [inspectSub, setInspectSub] = useState<SubmissionRecord | null>(null);
  const [resetTarget, setResetTarget] = useState<AdminUserItem | null>(null);
  const [resetPwInput, setResetPwInput] = useState('');
  const [resetBusy, setResetBusy] = useState(false);

  const handleResetPassword = async () => {
    if (!resetTarget) {
      return;
    }
    if (resetPwInput.length < 4) {
      Alert.alert('Invalid Password', 'Password must be at least 4 characters.');
      return;
    }
    setResetBusy(true);
    try {
      await updateAdminUser(resetTarget.user_id, {new_password: resetPwInput});
      const label =
        resetTarget.full_name || resetTarget.username || resetTarget.user_id;
      setResetTarget(null);
      setResetPwInput('');
      Alert.alert(
        'Password Updated ✓',
        `New password saved for ${label}. They can sign in immediately.`,
      );
    } catch (err: any) {
      Alert.alert('Reset Failed', err?.message || 'Could not reset password.');
    } finally {
      setResetBusy(false);
    }
  };

  const loadAll = useCallback(async () => {
    const session = await getAuthSession();
    setUser(session?.user || null);
    try {
      const [s, u, subs, pays, logsData] = await Promise.all([
        getAdminStats().catch(() => null),
        getAdminUsers(
          roleFilter || undefined,
          searchQuery || undefined,
          userStatusFilter || undefined,
        ).catch(() => []),
        getAdminSubmissions(
          statusFilter || undefined,
          roleFilter || undefined,
          searchQuery || undefined,
        ).catch(() => []),
        getAdminPayments(
          roleFilter || undefined,
          statusFilter || undefined,
        ).catch(() => []),
        getAdminLoginLogs().catch(() => ({rows: []})),
      ]);
      setStats(s);
      setUsers(u);
      setSubmissions(subs);
      setPayments(pays);
      const localOwner =
        String(session?.user?.email || '')
          .trim()
          .toLowerCase() === OWNER_GMAIL;
      const apiOwner = Boolean(logsData?.is_owner_gmail) && localOwner;
      setSheetMeta({
        isOwnerGmail: apiOwner,
        googleSheetUrl: apiOwner ? String(logsData?.google_sheet_url || '') : '',
      });
      setLoginRows(
        apiOwner && Array.isArray(logsData?.rows) ? logsData.rows : [],
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [roleFilter, statusFilter, userStatusFilter, searchQuery]);

  useFocusEffect(
    useCallback(() => {
      loadAll();
      const timer = setInterval(() => {
        loadAll();
      }, 10000);
      return () => clearInterval(timer);
    }, [loadAll]),
  );

  const handleLogout = async () => {
    await logoutV4();
    navigation.dispatch(
      CommonActions.reset({index: 0, routes: [{name: 'PortalLogin'}]}),
    );
  };

  const toggleUserStatus = async (item: AdminUserItem) => {
    const currentlyActive =
      item.status ? item.status === 'active' : item.is_active !== false;
    const nextStatus = currentlyActive ? 'suspended' : 'active';
    try {
      await updateAdminUser(item.user_id, {status: nextStatus});
      loadAll();
    } catch (err: any) {
      Alert.alert('Update Failed', err?.message || 'Could not update user.');
    }
  };

  const handleApproveUser = async (item: AdminUserItem) => {
    try {
      await approveAdminUser(item.user_id);
      Alert.alert(
        'Account Verified',
        `${item.full_name || item.username || item.email} (${item.role}) can now sign in.`,
      );
      loadAll();
    } catch (err: any) {
      Alert.alert('Verification Failed', err?.message || 'Could not verify user.');
    }
  };

  const handleRejectUser = async (item: AdminUserItem) => {
    try {
      await rejectAdminUser(item.user_id, 'Rejected by Admin');
      Alert.alert(
        'Account Rejected',
        `${item.full_name || item.username || item.email} was rejected.`,
      );
      loadAll();
    } catch (err: any) {
      Alert.alert('Rejection Failed', err?.message || 'Could not reject user.');
    }
  };

  const pendingUsersCount =
    stats?.pending_users ??
    users.filter(u => String(u.status || '').toLowerCase() === 'pending').length;

  const openInspect = async (sub: SubmissionRecord) => {
    setInspectSub(sub);
    try {
      const full = await getSubmissionDetail(sub.submission_id);
      setInspectSub(full);
    } catch {
      // keep summary
    }
  };

  const handleOverride = async (
    submissionId: string,
    decision: 'accepted' | 'rejected',
  ) => {
    try {
      await overrideAdminSubmission(
        submissionId,
        decision,
        `Admin override: ${decision}`,
      );
      setInspectSub(null);
      loadAll();
      Alert.alert('Updated', `Submission marked as ${decision}.`);
    } catch (err: any) {
      Alert.alert('Override Failed', err?.message || 'Error updating status.');
    }
  };

  const handleCreditPayment = async (paymentId: string) => {
    try {
      await creditAdminPayment(paymentId);
      loadAll();
      Alert.alert('Credited ✓', 'Incentive manually credited by Admin.');
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Could not credit payment.');
    }
  };

  const handleMarkPaid = async (paymentId: string) => {
    try {
      await markAdminPaymentPaid(paymentId);
      loadAll();
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Could not mark payment paid.');
    }
  };

  const pendingReviewCount =
    (stats?.pending_moderator ??
      stats?.submissions_by_status?.ai_reviewed ??
      0) +
    (stats?.pending_doctor ??
      stats?.submissions_by_status?.moderator_approved ??
      0);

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
              loadAll();
            }}
            tintColor="#FFFFFF"
          />
        }>
        <View style={styles.topBar}>
          <View style={{flex: 1}}>
            <Text style={styles.kicker}>GOVERNANCE PORTAL</Text>
            <Text style={styles.title}>Admin Dashboard</Text>
            {user?.fullName ? (
              <Text style={styles.subName}>{user.fullName}</Text>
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

        {/* KPI Cards */}
        <View style={styles.kpiGrid}>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Total Users</Text>
            <Text style={styles.kpiVal}>{stats?.total_users ?? users.length}</Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Pending Users</Text>
            <Text style={[styles.kpiVal, {color: '#FBBF24'}]}>
              {pendingUsersCount}
            </Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Case Reviews Pending</Text>
            <Text style={[styles.kpiVal, {color: V4_COLORS.warning}]}>
              {pendingReviewCount}
            </Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Submissions Today</Text>
            <Text style={styles.kpiVal}>
              {stats?.today_submissions ??
                stats?.submissions_today ??
                stats?.total_submissions ??
                submissions.length}
            </Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Total Paid Out</Text>
            <Text style={[styles.kpiVal, {color: V4_COLORS.success}]}>
              ₹
              {Number(
                stats?.total_payouts ?? stats?.total_payments_amount ?? 0,
              ).toFixed(0)}
            </Text>
          </View>
        </View>

        {pendingUsersCount > 0 ? (
          <TouchableOpacity
            style={styles.pendingBanner}
            onPress={() => {
              setTab('users');
              setUserStatusFilter('pending');
              setRoleFilter('');
            }}>
            <Text style={styles.pendingBannerTitle}>
              ⏳ {pendingUsersCount} Account{pendingUsersCount === 1 ? '' : 's'} Waiting for Admin Verification
            </Text>
            <Text style={styles.pendingBannerSub}>
              Tap to review and approve Doctor, ASHA, Moderator, Admin & Patient sign-ups →
            </Text>
          </TouchableOpacity>
        ) : null}

        {/* Section Navigation */}
        <View style={styles.tabsRow}>
          {(
            [
              {key: 'overview', label: 'Overview'},
              {key: 'users', label: 'Users'},
              {key: 'submissions', label: 'Cases'},
              {key: 'payments', label: 'Payouts'},
              ...(String(user?.email || '').trim().toLowerCase() === OWNER_GMAIL
                ? [{key: 'logs' as const, label: 'Sheet'}]
                : []),
            ] as const
          ).map(t => (
            <TouchableOpacity
              key={t.key}
              style={[styles.tabBtn, tab === t.key && styles.tabBtnActive]}
              onPress={() => setTab(t.key)}>
              <Text
                style={[
                  styles.tabText,
                  tab === t.key && styles.tabTextActive,
                ]}>
                {t.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {(tab === 'users' || tab === 'submissions') && (
          <View style={styles.filterBox}>
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search name, ID, email, phone..."
              placeholderTextColor="rgba(148,163,184,0.75)"
              style={styles.searchInput}
            />
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{marginTop: 8}}>
              {['', 'doctor', 'field_worker', 'moderator', 'admin', 'patient'].map(
                r => (
                  <TouchableOpacity
                    key={r || 'all'}
                    style={[
                      styles.filterChip,
                      roleFilter === r && styles.filterChipActive,
                    ]}
                    onPress={() => setRoleFilter(r)}>
                    <Text style={styles.filterChipText}>
                      {r ? r.replace('_', ' ') : 'All Roles'}
                    </Text>
                  </TouchableOpacity>
                ),
              )}
            </ScrollView>
            {tab === 'users' && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{marginTop: 8}}>
                {[
                  {key: '', label: 'All Statuses'},
                  {key: 'pending', label: 'Pending Verify'},
                  {key: 'active', label: 'Active'},
                  {key: 'rejected', label: 'Rejected'},
                  {key: 'suspended', label: 'Suspended'},
                ].map(st => (
                  <TouchableOpacity
                    key={st.key || 'all_u_st'}
                    style={[
                      styles.filterChip,
                      userStatusFilter === st.key && styles.filterChipActive,
                    ]}
                    onPress={() => setUserStatusFilter(st.key)}>
                    <Text style={styles.filterChipText}>{st.label}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </View>
        )}

        {loading ? (
          <ActivityIndicator color="#8B5CF6" style={{marginTop: 24}} />
        ) : null}

        {tab === 'overview' && (
          <>
            <Text style={styles.sectionTitle}>All-Access Portal Switcher</Text>
            <View style={styles.portalGrid}>
              {[
                {
                  label: '👨‍⚕️ Doctor Portal',
                  sub: 'Collect & Validate',
                  onPress: () => navigation.navigate('DoctorHome'),
                },
                {
                  label: '📥 Validation Queue',
                  sub: 'Approve ASHA Cases',
                  onPress: () => navigation.navigate('DoctorQueue'),
                },
                {
                  label: '📋 ASHA / Field Portal',
                  sub: '3-Photo Intake',
                  onPress: () => navigation.navigate('FieldWorkerHome'),
                },
                {
                  label: '🔍 Moderator QA',
                  sub: 'Photo Quality Review',
                  onPress: () => navigation.navigate('ModeratorHome'),
                },
                {
                  label: '🧭 Command Hub',
                  sub: 'Clinical Cohort View',
                  onPress: () =>
                    navigation.navigate('DoctorCommandHub', {
                      userRole: 'hospital_admin',
                    }),
                },
                {
                  label: '🩹 Patient View',
                  sub: 'Patient Journey Portal',
                  onPress: () =>
                    navigation.navigate('DoctorCommandHub', {
                      userRole: 'patient',
                    }),
                },
              ].map(p => (
                <TouchableOpacity
                  key={p.label}
                  style={styles.portalBtn}
                  onPress={p.onPress}>
                  <Text style={styles.portalBtnTitle}>{p.label}</Text>
                  <Text style={styles.portalBtnSub}>{p.sub}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={[styles.sectionTitle, {marginTop: 6}]}>
              Recent Activity
            </Text>
            {submissions.slice(0, 8).map(sub => {
              const badge = statusBadgeInfo(sub.status);
              return (
                <TouchableOpacity
                  key={sub.submission_id}
                  style={styles.rowCard}
                  onPress={() => openInspect(sub)}>
                  <View style={styles.rowTop}>
                    <Text style={styles.rowTitle}>
                      {sub.patient_name || 'Patient'} · {sub.patient_id}
                    </Text>
                    <View style={[styles.badge, {backgroundColor: badge.bg}]}>
                      <Text style={[styles.badgeText, {color: badge.color}]}>
                        {badge.label}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.rowSub}>
                    Role: {sub.submitter_role} · {formatShortDate(sub.created_at)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </>
        )}

        {tab === 'users' &&
          users.map(u => {
            const st = String(
              u.status || (u.is_active === false ? 'suspended' : 'active'),
            ).toLowerCase();
            const badgeBg =
              st === 'active'
                ? 'rgba(34, 197, 94, 0.2)'
                : st === 'pending'
                ? 'rgba(245, 158, 11, 0.22)'
                : 'rgba(239, 68, 68, 0.2)';
            const badgeColor =
              st === 'active'
                ? '#86EFAC'
                : st === 'pending'
                ? '#FDE68A'
                : '#FCA5A5';
            return (
              <View
                key={u.user_id}
                style={[
                  styles.rowCard,
                  st === 'pending' && styles.pendingRowCard,
                ]}>
                <View style={styles.rowTop}>
                  <View style={{flex: 1}}>
                    <Text style={styles.rowTitle}>
                      {u.full_name || u.username || u.email || 'User'}
                    </Text>
                    <Text style={styles.rowSub}>
                      {u.role}
                      {u.worker_type ? ` (${u.worker_type})` : ''} ·{' '}
                      {u.worker_id || u.email || u.phone}
                    </Text>
                    <Text style={[styles.rowSub, {color: '#93C5FD'}]}>
                      Hub: {u.hub_name || 'Midnapore Apex Hub'}
                    </Text>
                    {u.role === 'field_worker' && (
                      <Text style={[styles.rowSub, {color: '#FDE68A'}]}>
                        Under Mod:{' '}
                        {u.assigned_moderator_name ||
                          u.assigned_moderator_id ||
                          'Unassigned'}
                      </Text>
                    )}
                  </View>
                  <View style={[styles.badge, {backgroundColor: badgeBg}]}>
                    <Text
                      style={[
                        styles.badgeText,
                        {color: badgeColor, textTransform: 'uppercase'},
                      ]}>
                      {st}
                    </Text>
                  </View>
                </View>

                <View style={styles.userActionsRow}>
                  {st === 'pending' ? (
                    <>
                      <TouchableOpacity
                        style={[
                          styles.statusToggle,
                          {backgroundColor: 'rgba(34, 197, 94, 0.24)'},
                        ]}
                        onPress={() => handleApproveUser(u)}>
                        <Text
                          style={{
                            color: '#86EFAC',
                            fontWeight: '800',
                            fontSize: 11,
                          }}>
                          ✓ Verify & Approve
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          styles.statusToggle,
                          {backgroundColor: 'rgba(239, 68, 68, 0.22)'},
                        ]}
                        onPress={() => handleRejectUser(u)}>
                        <Text
                          style={{
                            color: '#FCA5A5',
                            fontWeight: '800',
                            fontSize: 11,
                          }}>
                          ✕ Reject
                        </Text>
                      </TouchableOpacity>
                    </>
                  ) : st === 'active' ? (
                    <TouchableOpacity
                      style={[
                        styles.statusToggle,
                        {backgroundColor: 'rgba(239, 68, 68, 0.2)'},
                      ]}
                      onPress={() => toggleUserStatus(u)}>
                      <Text
                        style={{
                          color: '#FCA5A5',
                          fontWeight: '800',
                          fontSize: 11,
                        }}>
                        Suspend Account
                      </Text>
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity
                      style={[
                        styles.statusToggle,
                        {backgroundColor: 'rgba(34, 197, 94, 0.22)'},
                      ]}
                      onPress={() => handleApproveUser(u)}>
                      <Text
                        style={{
                          color: '#86EFAC',
                          fontWeight: '800',
                          fontSize: 11,
                        }}>
                        ✓ Verify / Activate
                      </Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={[
                      styles.statusToggle,
                      {
                        backgroundColor: 'rgba(37, 99, 235, 0.22)',
                        marginLeft: 6,
                      },
                    ]}
                    onPress={() => {
                      setResetTarget(u);
                      setResetPwInput('');
                    }}>
                    <Text
                      style={{
                        color: '#93C5FD',
                        fontWeight: '800',
                        fontSize: 11,
                      }}>
                      🔑 Reset PW
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })}

        {tab === 'submissions' && (
          <>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{marginBottom: 10}}>
              {[
                '',
                'ai_reviewed',
                'moderator_approved',
                'accepted',
                'rejected',
                'moderator_rejected',
              ].map(st => (
                <TouchableOpacity
                  key={st || 'all_st'}
                  style={[
                    styles.filterChip,
                    statusFilter === st && styles.filterChipActive,
                  ]}
                  onPress={() => setStatusFilter(st)}>
                  <Text style={styles.filterChipText}>
                    {st ? st.replace('_', ' ') : 'All Statuses'}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            {submissions.map(sub => {
              const badge = statusBadgeInfo(sub.status);
              return (
                <TouchableOpacity
                  key={sub.submission_id}
                  style={styles.rowCard}
                  onPress={() => openInspect(sub)}>
                  <View style={styles.rowTop}>
                    <View style={{flex: 1}}>
                      <Text style={styles.rowTitle}>
                        {sub.patient_name || 'Patient'} · {sub.patient_id}
                      </Text>
                      <Text style={styles.rowSub}>
                        By {sub.submitted_by_name || sub.submitter_role} ·{' '}
                        {formatShortDate(sub.created_at)}
                      </Text>
                    </View>
                    <View style={[styles.badge, {backgroundColor: badge.bg}]}>
                      <Text style={[styles.badgeText, {color: badge.color}]}>
                        {badge.label}
                      </Text>
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })}
          </>
        )}

        {tab === 'payments' &&
          payments.map(p => (
            <View key={p.payment_id} style={styles.rowCard}>
              <View style={styles.rowTop}>
                <View style={{flex: 1}}>
                  <Text style={styles.rowTitle}>
                    ₹{Number(p.amount).toFixed(0)} · {p.role}
                  </Text>
                  <Text style={styles.rowSub}>
                    {p.user_name || p.user_id} · {p.description || p.submission_id}
                  </Text>
                </View>
                {p.status === 'paid' ? (
                  <View
                    style={[
                      styles.badge,
                      {backgroundColor: 'rgba(34, 197, 94, 0.2)'},
                    ]}>
                    <Text style={[styles.badgeText, {color: '#86EFAC'}]}>
                      Paid ✓
                    </Text>
                  </View>
                ) : p.status === 'pending_credit' ? (
                  <View style={{flexDirection: 'row', gap: 6}}>
                    <TouchableOpacity
                      style={[
                        styles.badge,
                        {backgroundColor: 'rgba(245, 158, 11, 0.28)'},
                      ]}
                      onPress={() => handleCreditPayment(p.payment_id)}>
                      <Text style={[styles.badgeText, {color: '#FDE68A'}]}>
                        ✓ Credit Now
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.badge,
                        {backgroundColor: 'rgba(37, 99, 235, 0.28)'},
                      ]}
                      onPress={() => handleMarkPaid(p.payment_id)}>
                      <Text style={[styles.badgeText, {color: '#93C5FD'}]}>
                        Mark Paid
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={[
                      styles.badge,
                      {backgroundColor: 'rgba(37, 99, 235, 0.28)'},
                    ]}
                    onPress={() => handleMarkPaid(p.payment_id)}>
                    <Text style={[styles.badgeText, {color: '#93C5FD'}]}>
                      Mark Paid
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          ))}

        {tab === 'logs' && (
          <>
            {!sheetMeta.isOwnerGmail || !sheetMeta.googleSheetUrl ? (
              <View
                style={[
                  styles.rowCard,
                  {
                    borderColor: 'rgba(245, 158, 11, 0.55)',
                    backgroundColor: 'rgba(245, 158, 11, 0.12)',
                  },
                ]}>
                <Text style={[styles.rowTitle, {color: '#FDE68A'}]}>
                  🔒 Private Live Sheet — Owner Access Only
                </Text>
                <Text style={styles.rowSub}>
                  This live Google Sheet belongs exclusively to {OWNER_GMAIL}. Sign out
                  and tap &quot;Continue with Google&quot; using {OWNER_GMAIL} to open it.
                </Text>
              </View>
            ) : (
              <>
                <TouchableOpacity
                  style={[
                    styles.rowCard,
                    {
                      borderColor: 'rgba(16, 185, 129, 0.55)',
                      backgroundColor: 'rgba(16, 185, 129, 0.14)',
                    },
                  ]}
                  onPress={() => Linking.openURL(sheetMeta.googleSheetUrl)}>
                  <Text style={[styles.rowTitle, {color: '#6EE7B7'}]}>
                    📊 Open Live Google Sheet ({OWNER_GMAIL}) →
                  </Text>
                  <Text style={styles.rowSub}>
                    Auto-synced live via Neon Postgres · All Admin, Moderator,
                    Doctor, ASHA/ICDS/CHO &amp; Patient logins
                  </Text>
                </TouchableOpacity>
                {loginRows.slice(0, 60).map((r, idx) => (
              <View
                key={`${r.user_id}-${r.created_at}-${idx}`}
                style={styles.rowCard}>
                <View style={styles.rowTop}>
                  <View style={{flex: 1}}>
                    <Text style={styles.rowTitle}>
                      {r.full_name || r.user_id || 'User'} · {r.role || 'user'}
                      {r.worker_type ? ` (${r.worker_type})` : ''}
                    </Text>
                    <Text style={styles.rowSub}>
                      {r.email || r.phone || r.username || r.worker_id || '—'} ·{' '}
                      {String(r.platform || 'website').toUpperCase()} ·{' '}
                      {r.auth_method || 'password'}
                    </Text>
                    <Text style={[styles.rowSub, {color: '#93C5FD'}]}>
                      {r.event_time_ist || r.created_at} ·{' '}
                      {r.district || 'Paschim Medinipur'}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.badge,
                      {backgroundColor: 'rgba(59, 130, 246, 0.22)'},
                    ]}>
                    <Text
                      style={[
                        styles.badgeText,
                        {color: '#93C5FD', textTransform: 'uppercase'},
                      ]}>
                      {String(r.event_type || 'login').replace(/_/g, ' ')}
                    </Text>
                  </View>
                </View>
              </View>
            ))}
              </>
            )}
          </>
        )}
      </ScrollView>

      {/* Submission Inspector & Override Modal */}
      <Modal
        visible={Boolean(inspectSub)}
        transparent
        animationType="slide"
        onRequestClose={() => setInspectSub(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <ScrollView>
              <Text style={styles.modalTitle}>
                {inspectSub?.patient_name || 'Patient'} ·{' '}
                {inspectSub?.patient_id}
              </Text>
              <Text style={styles.rowSub}>
                Status: {inspectSub?.status} · Submitter:{' '}
                {inspectSub?.submitter_role}
              </Text>
              <Text style={[styles.rowSub, {marginTop: 6}]}>
                Age {inspectSub?.patient_age ?? '—'} · BP{' '}
                {inspectSub?.bp_systolic ?? inspectSub?.patient_bp_systolic ?? '—'}
                /
                {inspectSub?.bp_diastolic ??
                  inspectSub?.patient_bp_diastolic ??
                  '—'}{' '}
                · Sugar{' '}
                {inspectSub?.blood_sugar ??
                  inspectSub?.patient_blood_sugar ??
                  '—'}
              </Text>
              {inspectSub?.diagnosis ? (
                <Text style={[styles.rowTitle, {marginTop: 8}]}>
                  Diagnosis: {inspectSub.diagnosis}
                </Text>
              ) : null}

              {inspectSub?.photos && inspectSub.photos.length > 0 && (
                <View style={styles.modalPhotos}>
                  {inspectSub.photos.map(ph => {
                    const uri = resolvePhotoUri(ph);
                    if (!uri) {
                      return null;
                    }
                    return (
                      <Image
                        key={ph.photo_id}
                        source={{uri}}
                        style={styles.modalPhotoImg}
                        resizeMode="cover"
                      />
                    );
                  })}
                </View>
              )}

              <View style={styles.overrideRow}>
                <TouchableOpacity
                  style={[
                    styles.overrideBtn,
                    {backgroundColor: V4_COLORS.success},
                  ]}
                  onPress={() =>
                    inspectSub &&
                    handleOverride(inspectSub.submission_id, 'accepted')
                  }>
                  <Text style={styles.overrideText}>Force Accept</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.overrideBtn,
                    {backgroundColor: V4_COLORS.danger},
                  ]}
                  onPress={() =>
                    inspectSub &&
                    handleOverride(inspectSub.submission_id, 'rejected')
                  }>
                  <Text style={styles.overrideText}>Force Reject</Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                style={styles.closeBtn}
                onPress={() => setInspectSub(null)}>
                <Text style={styles.overrideText}>Close</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Reset User Password Modal */}
      <Modal
        visible={Boolean(resetTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setResetTarget(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Reset User Password</Text>
            <Text style={styles.modalSub}>
              {resetTarget?.full_name || resetTarget?.username} (
              {resetTarget?.role} ·{' '}
              {resetTarget?.worker_id ||
                resetTarget?.email ||
                resetTarget?.user_id}
              )
            </Text>
            <TextInput
              value={resetPwInput}
              onChangeText={setResetPwInput}
              placeholder="Enter new login password (min 4 chars)"
              placeholderTextColor="rgba(148,163,184,0.75)"
              style={[styles.searchInput, {marginBottom: 14}]}
            />
            <View style={styles.overrideRow}>
              <TouchableOpacity
                style={[styles.overrideBtn, {backgroundColor: '#334155'}]}
                onPress={() => {
                  setResetTarget(null);
                  setResetPwInput('');
                }}>
                <Text style={styles.overrideText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.overrideBtn,
                  {backgroundColor: V4_COLORS.primary},
                  resetBusy && {opacity: 0.6},
                ]}
                disabled={resetBusy}
                onPress={handleResetPassword}>
                <Text style={styles.overrideText}>
                  {resetBusy ? 'Saving…' : 'Save Password'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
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
    color: '#A78BFA',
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
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  kpiCard: {
    width: '48.8%',
    backgroundColor: V4_COLORS.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
    padding: 13,
    marginBottom: 10,
  },
  kpiLabel: {fontSize: 11, color: V4_COLORS.mutedText, fontWeight: '700'},
  kpiVal: {
    fontSize: 24,
    fontWeight: '900',
    color: V4_COLORS.text,
    marginTop: 4,
  },
  tabsRow: {
    flexDirection: 'row',
    backgroundColor: V4_COLORS.card,
    borderRadius: 12,
    padding: 4,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
  },
  tabBtn: {flex: 1, paddingVertical: 9, alignItems: 'center', borderRadius: 9},
  tabBtnActive: {backgroundColor: V4_COLORS.primary},
  tabText: {color: V4_COLORS.mutedText, fontWeight: '800', fontSize: 12},
  tabTextActive: {color: '#FFFFFF'},
  filterBox: {marginBottom: 12},
  searchInput: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
    backgroundColor: V4_COLORS.inputBg,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: V4_COLORS.text,
    fontSize: 13,
  },
  filterChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: V4_COLORS.card,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
    marginRight: 8,
  },
  filterChipActive: {
    backgroundColor: 'rgba(37, 99, 235, 0.28)',
    borderColor: V4_COLORS.primary,
  },
  filterChipText: {
    color: V4_COLORS.text,
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'capitalize',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: V4_COLORS.text,
    marginBottom: 10,
  },
  rowCard: {
    backgroundColor: V4_COLORS.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
    padding: 13,
    marginBottom: 10,
  },
  rowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  rowTitle: {color: V4_COLORS.text, fontWeight: '800', fontSize: 14},
  rowSub: {color: V4_COLORS.mutedText, fontSize: 12, marginTop: 3},
  badge: {paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8},
  badgeText: {fontSize: 11, fontWeight: '800'},
  statusToggle: {paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8},
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    justifyContent: 'center',
    padding: 18,
  },
  modalCard: {
    maxHeight: '85%',
    backgroundColor: V4_COLORS.cardSolid,
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
  },
  modalTitle: {color: V4_COLORS.text, fontWeight: '900', fontSize: 18},
  modalPhotos: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  modalPhotoImg: {width: '31%', height: 90, borderRadius: 10},
  overrideRow: {flexDirection: 'row', gap: 10, marginTop: 16},
  overrideBtn: {
    flex: 1,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  overrideText: {color: '#FFFFFF', fontWeight: '900', fontSize: 13},
  closeBtn: {
    marginTop: 10,
    backgroundColor: '#334155',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  pendingBanner: {
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.5)',
    padding: 13,
    marginBottom: 14,
  },
  pendingBannerTitle: {
    color: '#FDE68A',
    fontWeight: '900',
    fontSize: 13,
  },
  pendingBannerSub: {
    color: '#FEF3C7',
    fontSize: 12,
    marginTop: 4,
  },
  portalGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  portalBtn: {
    width: '48.8%',
    backgroundColor: 'rgba(139, 92, 246, 0.12)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.35)',
    padding: 11,
    marginBottom: 9,
  },
  portalBtnTitle: {
    color: V4_COLORS.text,
    fontWeight: '800',
    fontSize: 12,
  },
  portalBtnSub: {
    color: V4_COLORS.mutedText,
    fontSize: 11,
    marginTop: 3,
  },
  pendingRowCard: {
    borderColor: 'rgba(245, 158, 11, 0.45)',
    backgroundColor: 'rgba(245, 158, 11, 0.08)',
  },
  userActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 10,
  },
});
