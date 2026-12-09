import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { supabase, isSupabaseConfigured } from '../services/supabaseClient';

const AuthContext = createContext();

const USERS_STORAGE_KEY = 'gramaseva_registered_users';
const SESSION_STORAGE_KEY = 'gramaseva_active_session';

const mapSupabaseUser = (u) => {
  const profile = Array.isArray(u.provider_profiles)
    ? u.provider_profiles[0]
    : u.provider_profiles;

  return {
    id: u.id,
    role: u.role,
    fullName: u.full_name,
    phone: u.phone,
    password: u.password_hash,
    district: u.district,
    mandal: u.mandal,
    village: u.village,
    services: profile?.services_list || [],
    experienceYears: profile?.experience_years || 1,
    rating: profile?.rating || 5.0,
    completedJobs: profile?.completed_jobs || 0,
    verified: profile ? profile.status === 'VERIFIED' : true,
    createdAt: u.created_at
  };
};

export const AuthProvider = ({ children }) => {
  // Store of registered accounts
  const [users, setUsers] = useState(() => {
    try {
      const stored = localStorage.getItem(USERS_STORAGE_KEY);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });

  // Current session
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const session = localStorage.getItem(SESSION_STORAGE_KEY);
      return session ? JSON.parse(session) : null;
    } catch {
      return null;
    }
  });

  const refreshUsers = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) return;
    try {
      const { data, error } = await supabase
        .from('users')
        .select('*, provider_profiles(*)')
        .order('created_at', { ascending: false });

      if (error) {
        console.warn('Could not load users from Supabase:', error.message);
        return;
      }

      if (data) {
        setUsers(data.map(mapSupabaseUser));
      }
    } catch (err) {
      console.warn('Could not load users from Supabase:', err);
    }
  }, []);

  // Load registered users from live Supabase + subscribe to realtime & focus updates
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) return;

    refreshUsers();

    const channel = supabase
      .channel('gramaseva-users-sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'users' },
        () => {
          refreshUsers();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'provider_profiles' },
        () => {
          refreshUsers();
        }
      )
      .subscribe();

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        refreshUsers();
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    const pollInterval = setInterval(refreshUsers, 15000);

    return () => {
      supabase.removeChannel(channel);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      clearInterval(pollInterval);
    };
  }, [refreshUsers]);

  useEffect(() => {
    localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(users));
  }, [users]);

  useEffect(() => {
    if (currentUser) {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(currentUser));
    } else {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  }, [currentUser]);

  // Citizen Registration
  const registerCitizen = async ({ fullName, phone, password, district, mandal, village }) => {
    const existing = users.find((u) => u.phone === phone);
    if (existing) {
      throw new Error('A user with this mobile number is already registered.');
    }

    let assignedId = `usr-${Date.now()}`;
    let createdAt = new Date().toISOString();

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('users')
        .insert({
          phone,
          full_name: fullName,
          password_hash: password,
          role: 'CITIZEN',
          district,
          mandal,
          village,
          preferred_language: 'en'
        })
        .select()
        .single();

      if (error) {
        if (error.code === '23505') {
          throw new Error('A user with this mobile number is already registered.');
        }
        throw new Error(error.message || 'Database registration failed.');
      }

      if (data) {
        assignedId = data.id;
        createdAt = data.created_at || createdAt;
      }
    }

    const newUser = {
      id: assignedId,
      role: 'CITIZEN',
      fullName,
      phone,
      password,
      district,
      mandal,
      village,
      createdAt
    };

    setUsers((prev) => [newUser, ...prev.filter((u) => u.phone !== phone)]);
    setCurrentUser(newUser);
    refreshUsers();
    return newUser;
  };

  // Provider Registration
  const registerProvider = async ({
    fullName,
    phone,
    password,
    district,
    mandal,
    village,
    services,
    experienceYears
  }) => {
    const existing = users.find((u) => u.phone === phone);
    if (existing) {
      throw new Error('A technician with this mobile number is already registered.');
    }

    let assignedId = `prov-${Date.now()}`;
    let createdAt = new Date().toISOString();
    const parsedExp = parseInt(experienceYears, 10) || 1;

    if (isSupabaseConfigured && supabase) {
      const { data: userRow, error: uErr } = await supabase
        .from('users')
        .insert({
          phone,
          full_name: fullName,
          password_hash: password,
          role: 'PROVIDER',
          district,
          mandal,
          village,
          preferred_language: 'en'
        })
        .select()
        .single();

      if (uErr) {
        if (uErr.code === '23505') {
          throw new Error('A technician with this mobile number is already registered.');
        }
        throw new Error(uErr.message || 'Failed to create user in database.');
      }

      if (userRow) {
        assignedId = userRow.id;
        createdAt = userRow.created_at || createdAt;

        const { error: pErr } = await supabase
          .from('provider_profiles')
          .insert({
            user_id: userRow.id,
            experience_years: parsedExp,
            rating: 5.0,
            completed_jobs: 0,
            status: 'VERIFIED',
            services_list: services || []
          });

        if (pErr) {
          throw new Error(pErr.message || 'Failed to create technician profile in database.');
        }
      }
    }

    const newProvider = {
      id: assignedId,
      role: 'PROVIDER',
      fullName,
      phone,
      password,
      district,
      mandal,
      village,
      services: services || [],
      experienceYears: parsedExp,
      rating: 5.0,
      completedJobs: 0,
      verified: true,
      createdAt
    };

    setUsers((prev) => [newProvider, ...prev.filter((u) => u.phone !== phone)]);
    setCurrentUser(newProvider);
    refreshUsers();
    return newProvider;
  };

  // Login for Citizen or Provider
  const login = async ({ phone, password, role }) => {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('users')
        .select('*, provider_profiles(*)')
        .eq('phone', phone)
        .eq('password_hash', password)
        .maybeSingle();

      if (error) {
        console.warn('Supabase login query error:', error.message);
      } else if (data) {
        if (role && data.role !== role) {
          throw new Error(`This mobile number is registered as a ${data.role}, not ${role}. Please use the correct tab.`);
        }

        const loggedInUser = mapSupabaseUser(data);
        setUsers((prev) => {
          const exists = prev.some((u) => u.id === loggedInUser.id);
          return exists
            ? prev.map((u) => (u.id === loggedInUser.id ? loggedInUser : u))
            : [loggedInUser, ...prev];
        });
        setCurrentUser(loggedInUser);
        return loggedInUser;
      } else {
        throw new Error('Invalid mobile number or password. Please verify your credentials or register a new account.');
      }
    }

    // Fallback to local users list when running offline or if network failed
    const user = users.find(
      (u) => u.phone === phone && u.password === password && (role ? u.role === role : true)
    );

    if (!user) {
      throw new Error('Invalid mobile number or password. Please verify your credentials or register a new account.');
    }

    setCurrentUser(user);
    return user;
  };

  // Official Admin Login
  const loginAdmin = ({ email, password }) => {
    if (
      email.trim().toLowerCase() === 'admin@gramaseva.ap.gov.in' &&
      password === 'admin@ap2026'
    ) {
      const adminUser = {
        id: 'admin-001',
        role: 'ADMIN',
        fullName: 'Chief Administrative Officer (AP GramaSeva)',
        email: 'admin@gramaseva.ap.gov.in',
        department: 'Department of Rural Governance',
        state: 'Andhra Pradesh'
      };
      setCurrentUser(adminUser);
      return adminUser;
    }
    throw new Error('Invalid Administrative Credentials. Authorized State Personnel Only.');
  };

  const logout = () => {
    setCurrentUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        users,
        currentUser,
        isAuthenticated: Boolean(currentUser),
        role: currentUser?.role || null,
        registerCitizen,
        registerProvider,
        login,
        loginAdmin,
        logout,
        refreshUsers
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
