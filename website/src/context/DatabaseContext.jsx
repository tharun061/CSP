import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { apDistricts, findClosestAPDistrict, calculateHaversineDistance } from '../data/apDistricts';
import { servicesData } from '../data/servicesData';
import { useAuth } from './AuthContext';
import { supabase, isSupabaseConfigured } from '../services/supabaseClient';

const DatabaseContext = createContext();

const BOOKINGS_KEY = 'gramaseva_db_bookings';
const CLAIMS_KEY = 'gramaseva_db_guarantee_claims';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (val) => typeof val === 'string' && UUID_REGEX.test(val);

const mapBookingRow = (b, claimsList = []) => {
  const matchingClaim = claimsList.find(
    (c) => c.booking_id === b.id || c.booking_code === b.booking_code
  );
  return {
    id: b.id,
    code: b.booking_code,
    customerId: b.customer_id,
    serviceId: b.service_id,
    serviceName: b.service_name,
    providerId: b.provider_id,
    providerName: b.provider_name,
    providerPhone: b.provider_phone,
    customerName: b.customer_name,
    customerPhone: b.customer_phone,
    district: b.district,
    mandal: b.mandal,
    village: b.village,
    scheduledDate: b.scheduled_date,
    scheduledTime: b.scheduled_time,
    status: b.status,
    startOtp: b.start_otp,
    completeOtp: b.complete_otp,
    baseVisitFee: parseFloat(b.base_visit_fee) || 50,
    workCharges: parseFloat(b.work_charges) || 0,
    totalAmount: parseFloat(b.total_amount) || 50,
    workDetails: b.work_details || '',
    guaranteeActive: Boolean(b.guarantee_active),
    guaranteeExpiresAt: b.guarantee_expires_at,
    completedAt: b.completed_at,
    createdAt: b.created_at,
    assignedWorkerB: matchingClaim?.worker_b_name || null
  };
};

const mapClaimRow = (c, bookingsList = []) => {
  const matchingBooking = bookingsList.find(
    (b) => b.id === c.booking_id || b.booking_code === c.booking_code
  );
  return {
    id: c.id,
    bookingId: c.booking_id,
    bookingCode: c.booking_code,
    serviceName: matchingBooking?.service_name || 'Service Guarantee Claim',
    customerName: c.customer_name,
    customerPhone: c.customer_phone,
    district: c.district,
    mandal: c.mandal,
    originalWorkerAId: c.worker_a_id,
    originalWorkerAName: c.worker_a_name,
    assignedWorkerBId: c.worker_b_id,
    assignedWorkerBName: c.worker_b_name,
    issueDescription: c.issue_description,
    status: c.status,
    filedAt: c.filed_at,
    resolvedAt: c.resolved_at
  };
};

export const DatabaseProvider = ({ children }) => {
  const { users, currentUser, refreshUsers } = useAuth();

  // Active Selected District (default: Tirupati)
  const [selectedDistrict, setSelectedDistrict] = useState(apDistricts[21]);
  const [selectedMandal, setSelectedMandal] = useState(apDistricts[21].mandals[0]);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsStatus, setGpsStatus] = useState(null);

  const [syncStatus, setSyncStatus] = useState({
    syncing: false,
    lastSyncedAt: null,
    error: null
  });

  // Bookings Store
  const [bookings, setBookings] = useState(() => {
    try {
      const stored = localStorage.getItem(BOOKINGS_KEY);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });

  // Guarantee Claims Store
  const [claims, setClaims] = useState(() => {
    try {
      const stored = localStorage.getItem(CLAIMS_KEY);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });

  const refreshData = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) return;

    setSyncStatus((prev) => ({ ...prev, syncing: true, error: null }));

    try {
      const [bookingsRes, claimsRes] = await Promise.all([
        supabase
          .from('bookings')
          .select('*')
          .order('created_at', { ascending: false }),
        supabase
          .from('guarantee_claims')
          .select('*')
          .order('filed_at', { ascending: false })
      ]);

      if (bookingsRes.error) {
        throw new Error(`Bookings sync failed: ${bookingsRes.error.message}`);
      }
      if (claimsRes.error) {
        throw new Error(`Claims sync failed: ${claimsRes.error.message}`);
      }

      const rawBookings = bookingsRes.data || [];
      const rawClaims = claimsRes.data || [];

      setBookings(rawBookings.map((b) => mapBookingRow(b, rawClaims)));
      setClaims(rawClaims.map((c) => mapClaimRow(c, rawBookings)));
      setSyncStatus({
        syncing: false,
        lastSyncedAt: new Date().toISOString(),
        error: null
      });
    } catch (err) {
      console.warn('Could not sync with Supabase tables:', err);
      setSyncStatus((prev) => ({
        ...prev,
        syncing: false,
        error: err.message || 'Sync failed'
      }));
    }
  }, []);

  // Fetch live bookings and claims on mount, auth change, realtime events, focus, and polling
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) return;

    refreshData();

    const channel = supabase
      .channel('gramaseva-db-sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bookings' },
        () => {
          refreshData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'guarantee_claims' },
        () => {
          refreshData();
        }
      )
      .subscribe();

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        refreshData();
        refreshUsers();
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    const pollInterval = setInterval(refreshData, 12000);

    return () => {
      supabase.removeChannel(channel);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      clearInterval(pollInterval);
    };
  }, [refreshData, refreshUsers, currentUser?.id]);

  useEffect(() => {
    localStorage.setItem(BOOKINGS_KEY, JSON.stringify(bookings));
  }, [bookings]);

  useEffect(() => {
    localStorage.setItem(CLAIMS_KEY, JSON.stringify(claims));
  }, [claims]);

  // Combine registered providers from users
  const registeredProviders = users.filter((u) => u.role === 'PROVIDER');
  const allProviders = registeredProviders.map((p) => {
    const distData = apDistricts.find((d) => d.nameEn === p.district) || selectedDistrict;
    return {
      ...p,
      lat: distData.lat,
      lng: distData.lng,
      completedJobs: p.completedJobs || 0,
      rating: p.rating || 5.0
    };
  });

  // Geolocation trigger
  const detectGpsLocation = () => {
    if (!navigator.geolocation) {
      setGpsStatus({ success: false, message: 'Geolocation is not supported by your browser.' });
      return;
    }

    setGpsLoading(true);
    setGpsStatus(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        const closest = findClosestAPDistrict(latitude, longitude);
        setSelectedDistrict(closest);
        setSelectedMandal(closest.mandals[0]);
        setGpsLoading(false);
        setGpsStatus({
          success: true,
          message: `GPS Auto-Detected: ${closest.nameEn} District (${closest.distanceKm || 0} km from your coordinates)`
        });
      },
      () => {
        setGpsLoading(false);
        setGpsStatus({
          success: false,
          message: 'Location access was not granted. Showing Tirupati district by default.'
        });
      },
      { timeout: 10000, enableHighAccuracy: true }
    );
  };

  const changeDistrict = (districtId) => {
    const found = apDistricts.find((d) => d.id === districtId);
    if (found) {
      setSelectedDistrict(found);
      setSelectedMandal(found.mandals[0]);
      setGpsStatus(null);
    }
  };

  // Get nearby technicians for active district & optional service
  const getNearbyProviders = (serviceSlug = null) => {
    return allProviders
      .filter((p) => {
        const matchesDistrict =
          p.district?.toLowerCase() === selectedDistrict.nameEn.toLowerCase() ||
          p.district?.toLowerCase() === selectedDistrict.id.toLowerCase();

        if (!serviceSlug) return matchesDistrict;

        const targetService = servicesData.find((s) => s.slug === serviceSlug);
        if (!targetService) return matchesDistrict;

        const matchesService = (p.services || []).some(
          (s) => s.toLowerCase() === targetService.name_en.toLowerCase()
        );
        return matchesDistrict && matchesService;
      })
      .map((p) => {
        const distance = calculateHaversineDistance(
          selectedDistrict.lat,
          selectedDistrict.lng,
          p.lat,
          p.lng
        );
        return {
          ...p,
          distanceKm: distance === 0 ? 1.5 : distance
        };
      })
      .sort((a, b) => a.distanceKm - b.distanceKm);
  };

  // Create new citizen booking (Inserts row into Supabase bookings table!)
  const createBooking = async ({
    serviceId,
    serviceName,
    providerId,
    providerName,
    providerPhone,
    customerId,
    customerName,
    customerPhone,
    district,
    mandal,
    village,
    scheduledDate,
    scheduledTime
  }) => {
    const startOtp = Math.floor(1000 + Math.random() * 9000).toString();
    const completeOtp = Math.floor(1000 + Math.random() * 9000).toString();
    const bookingCode = `GRM-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 90000)}`;
    let assignedId = `bkg-${Date.now()}`;
    let createdAt = new Date().toISOString();

    if (isSupabaseConfigured && supabase) {
      const bkgPayload = {
        booking_code: bookingCode,
        customer_name: customerName,
        customer_phone: customerPhone,
        provider_name: providerName,
        provider_phone: providerPhone,
        service_name: serviceName,
        district: district || selectedDistrict.nameEn,
        mandal: mandal || selectedMandal,
        village,
        scheduled_date: scheduledDate || new Date().toISOString().split('T')[0],
        scheduled_time: scheduledTime || '10:00 AM - 12:00 PM',
        base_visit_fee: 50.0,
        work_charges: 0.0,
        total_amount: 50.0,
        status: 'CONFIRMED',
        start_otp: startOtp,
        complete_otp: completeOtp
      };

      if (isUuid(customerId)) {
        bkgPayload.customer_id = customerId;
      }
      if (isUuid(providerId)) {
        bkgPayload.provider_id = providerId;
      }
      if (isUuid(serviceId)) {
        bkgPayload.service_id = serviceId;
      }

      const { data, error } = await supabase
        .from('bookings')
        .insert(bkgPayload)
        .select()
        .single();

      if (error) {
        throw new Error(`Could not save booking to database: ${error.message}`);
      }

      if (data) {
        assignedId = data.id;
        createdAt = data.created_at || createdAt;
      }
    }

    const newBooking = {
      id: assignedId,
      code: bookingCode,
      customerId: isUuid(customerId) ? customerId : null,
      serviceId,
      serviceName,
      providerId: isUuid(providerId) ? providerId : providerId || null,
      providerName,
      providerPhone,
      customerName,
      customerPhone,
      district: district || selectedDistrict.nameEn,
      mandal: mandal || selectedMandal,
      village,
      scheduledDate: scheduledDate || new Date().toISOString().split('T')[0],
      scheduledTime: scheduledTime || '10:00 AM - 12:00 PM',
      baseVisitFee: 50,
      workCharges: 0,
      totalAmount: 50,
      workDetails: '',
      status: 'CONFIRMED',
      startOtp,
      completeOtp,
      createdAt,
      completedAt: null,
      guaranteeExpiresAt: null,
      guaranteeActive: false,
      assignedWorkerB: null
    };

    setBookings((prev) => [newBooking, ...prev.filter((b) => b.id !== assignedId)]);
    return newBooking;
  };

  // Provider advances status (Updates row in Supabase bookings table!)
  const updateBookingStatus = async (bookingId, newStatus) => {
    if (isSupabaseConfigured && supabase) {
      if (!isUuid(bookingId)) {
        throw new Error('This booking is not synced with Supabase yet. Please refresh and try again.');
      }
      const { error } = await supabase
        .from('bookings')
        .update({ status: newStatus })
        .eq('id', bookingId)
        .select()
        .single();

      if (error) {
        throw new Error(`Failed to update booking status: ${error.message}`);
      }
    }

    setBookings((prev) =>
      prev.map((b) => (b.id === bookingId ? { ...b, status: newStatus } : b))
    );
  };

  // Provider completes job and uploads work details + payment breakdown
  const completeJobWithUpload = async ({ bookingId, additionalWorkCharges, workDetails }) => {
    const charges = parseFloat(additionalWorkCharges) || 0;
    const completedAt = new Date();
    const guaranteeExpiry = new Date(completedAt.getTime() + 30 * 24 * 60 * 60 * 1000);
    const detailsText = workDetails || 'Routine service diagnostics and repairs completed.';

    if (isSupabaseConfigured && supabase) {
      if (!isUuid(bookingId)) {
        throw new Error('This booking is not synced with Supabase yet. Please refresh and try again.');
      }

      const { error } = await supabase
        .from('bookings')
        .update({
          status: 'COMPLETED',
          work_charges: charges,
          total_amount: 50 + charges,
          work_details: detailsText,
          completed_at: completedAt.toISOString(),
          guarantee_expires_at: guaranteeExpiry.toISOString(),
          guarantee_active: true
        })
        .eq('id', bookingId)
        .select()
        .single();

      if (error) {
        throw new Error(`Failed to complete job in database: ${error.message}`);
      }
    }

    setBookings((prev) =>
      prev.map((b) => {
        if (b.id === bookingId) {
          return {
            ...b,
            status: 'COMPLETED',
            workCharges: charges,
            totalAmount: b.baseVisitFee + charges,
            workDetails: detailsText,
            completedAt: completedAt.toISOString(),
            guaranteeExpiresAt: guaranteeExpiry.toISOString(),
            guaranteeActive: true
          };
        }
        return b;
      })
    );
  };

  // Citizen files a 30-Day Guarantee Claim (Inserts row into Supabase guarantee_claims table!)
  const fileGuaranteeClaim = async ({ bookingId, issueDescription }) => {
    const targetBooking = bookings.find((b) => b.id === bookingId);
    if (!targetBooking) throw new Error('Booking record not found.');

    let claimId = `claim-${Date.now()}`;
    let filedAt = new Date().toISOString();

    const matchedProvider = !isUuid(targetBooking.providerId)
      ? allProviders.find((p) => p.phone === targetBooking.providerPhone && isUuid(p.id))
      : null;
    const resolvedWorkerAId = isUuid(targetBooking.providerId)
      ? targetBooking.providerId
      : matchedProvider?.id || null;

    if (isSupabaseConfigured && supabase) {
      if (!isUuid(bookingId)) {
        throw new Error('This booking is not synced with Supabase yet. Please refresh and try again.');
      }

      const insertPayload = {
        booking_id: bookingId,
        booking_code: targetBooking.code,
        customer_name: targetBooking.customerName,
        customer_phone: targetBooking.customerPhone,
        district: targetBooking.district,
        mandal: targetBooking.mandal,
        worker_a_name: targetBooking.providerName,
        issue_description: issueDescription,
        status: 'UNDER_REVIEW'
      };

      if (resolvedWorkerAId) {
        insertPayload.worker_a_id = resolvedWorkerAId;
      }

      const { data: claimData, error: claimErr } = await supabase
        .from('guarantee_claims')
        .insert(insertPayload)
        .select()
        .single();

      if (claimErr) {
        throw new Error(`Could not file guarantee claim: ${claimErr.message}`);
      }

      if (claimData) {
        claimId = claimData.id;
        filedAt = claimData.filed_at || filedAt;
      }

      const { error: bkgErr } = await supabase
        .from('bookings')
        .update({ status: 'GUARANTEE_CLAIMED' })
        .eq('id', bookingId);

      if (bkgErr) {
        throw new Error(`Claim saved, but booking status update failed: ${bkgErr.message}`);
      }
    }

    const newClaim = {
      id: claimId,
      bookingId: targetBooking.id,
      bookingCode: targetBooking.code,
      serviceName: targetBooking.serviceName,
      customerName: targetBooking.customerName,
      customerPhone: targetBooking.customerPhone,
      district: targetBooking.district,
      mandal: targetBooking.mandal,
      originalWorkerAId: resolvedWorkerAId,
      originalWorkerAName: targetBooking.providerName,
      assignedWorkerBId: null,
      assignedWorkerBName: null,
      issueDescription,
      status: 'UNDER_REVIEW',
      filedAt
    };

    setClaims((prev) => [newClaim, ...prev.filter((c) => c.id !== claimId)]);
    setBookings((prev) =>
      prev.map((b) => (b.id === bookingId ? { ...b, status: 'GUARANTEE_CLAIMED' } : b))
    );

    return newClaim;
  };

  // Admin resolves claim and assigns independent Worker B
  const assignWorkerB = async ({ claimId, workerBId }) => {
    const targetClaim = claims.find((c) => c.id === claimId);
    if (!targetClaim) throw new Error('Claim record not found.');

    const workerB = allProviders.find((p) => p.id === workerBId);
    if (!workerB) throw new Error('Selected technician does not exist.');

    if (targetClaim.originalWorkerAId && targetClaim.originalWorkerAId === workerB.id) {
      throw new Error('Worker B must be an independent technician (Worker B != Worker A).');
    }

    const resolvedAt = new Date().toISOString();

    if (isSupabaseConfigured && supabase) {
      if (!isUuid(claimId)) {
        throw new Error('This claim is not synced with Supabase yet. Please refresh and try again.');
      }

      const claimUpdate = {
        worker_b_name: workerB.fullName,
        status: 'WORKER_B_ASSIGNED',
        resolved_at: resolvedAt
      };
      if (isUuid(workerB.id)) {
        claimUpdate.worker_b_id = workerB.id;
      }

      const { error: claimErr } = await supabase
        .from('guarantee_claims')
        .update(claimUpdate)
        .eq('id', claimId)
        .select()
        .single();

      if (claimErr) {
        throw new Error(`Failed to assign Worker B in database: ${claimErr.message}`);
      }

      if (isUuid(targetClaim.bookingId)) {
        const { error: bkgErr } = await supabase
          .from('bookings')
          .update({ status: 'GUARANTEE_RESOLVED' })
          .eq('id', targetClaim.bookingId);

        if (bkgErr) {
          throw new Error(`Worker B assigned, but booking status update failed: ${bkgErr.message}`);
        }
      }
    }

    setClaims((prev) =>
      prev.map((c) => {
        if (c.id === claimId) {
          return {
            ...c,
            assignedWorkerBId: workerB.id,
            assignedWorkerBName: workerB.fullName,
            status: 'WORKER_B_ASSIGNED',
            resolvedAt
          };
        }
        return c;
      })
    );

    setBookings((prev) =>
      prev.map((b) => {
        if (b.id === targetClaim.bookingId) {
          return {
            ...b,
            status: 'GUARANTEE_RESOLVED',
            assignedWorkerB: workerB.fullName
          };
        }
        return b;
      })
    );
  };

  return (
    <DatabaseContext.Provider
      value={{
        selectedDistrict,
        selectedMandal,
        setSelectedMandal,
        changeDistrict,
        detectGpsLocation,
        gpsLoading,
        gpsStatus,
        services: servicesData,
        allProviders,
        getNearbyProviders,
        bookings,
        claims,
        syncStatus,
        refreshData,
        createBooking,
        updateBookingStatus,
        completeJobWithUpload,
        fileGuaranteeClaim,
        assignWorkerB
      }}
    >
      {children}
    </DatabaseContext.Provider>
  );
};

export const useDatabase = () => {
  const context = useContext(DatabaseContext);
  if (!context) {
    throw new Error('useDatabase must be used within a DatabaseProvider');
  }
  return context;
};
