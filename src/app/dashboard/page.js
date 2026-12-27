'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { UserButton, useUser } from '@clerk/nextjs';
import { Search, Plus, Loader2, ShieldCheck, Key, Shield, Filter, AlertCircle, RefreshCw, Trash2, Heart, X } from 'lucide-react';
import { decryptData, encryptData } from '@/lib/crypto';
import MasterPasswordModal from '@/components/MasterPasswordModal';
import AddPasswordModal from '@/components/AddPasswordModal';
import EditPasswordModal from '@/components/EditPasswordModal';
import PasswordCard from '@/components/PasswordCard';
import ChangeMasterPasswordModal from '@/components/ChangeMasterPasswordModal';
import ThemeToggle from '@/components/ThemeToggle';

export default function Dashboard() {
  const { user } = useUser();
  const [masterPassword, setMasterPassword] = useState('');
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [records, setRecords] = useState(null); // RAW encrypted records from server
  const [isLoadingRecords, setIsLoadingRecords] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState('all'); // 'all' | 'favorite' | 'unfavorite'
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState(null);
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  const searchInputRef = useRef(null);
  
  // Custom Toast State
  const [toast, setToast] = useState(null);

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast(null);
    }, 3000);
  };

  // Fetch encrypted records from the API route (connected to Google Sheets)
  const fetchRecords = async (silent = false) => {
    if (!silent) setIsLoadingRecords(true);
    try {
      const res = await fetch('/api/passwords');
      if (res.ok) {
        const data = await res.json();
        setRecords(data);
      } else {
        console.error('Failed to load credentials');
        showToast('Error loading credentials from Google Sheets', 'danger');
      }
    } catch (err) {
      console.error(err);
      showToast('Network error while fetching database', 'danger');
    } finally {
      setIsLoadingRecords(false);
    }
  };

  useEffect(() => {
    fetchRecords();
  }, []);

  // Auto-lock vault on inactivity (10 minutes)
  useEffect(() => {
    if (!isUnlocked) return;

    let timeoutId;
    const INACTIVITY_TIMEOUT = 10 * 60 * 1000; // 10 minutes

    const resetTimer = () => {
      if (timeoutId) clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        handleLock();
        // Delay showing toast slightly to avoid React batch state update warnings
        setTimeout(() => {
          showToast('Vault auto-locked due to inactivity.', 'danger');
        }, 100);
      }, INACTIVITY_TIMEOUT);
    };

    // Set initial timer
    resetTimer();

    // List of events that represent user activity
    const activityEvents = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart'];
    
    activityEvents.forEach(event => {
      window.addEventListener(event, resetTimer);
    });

    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      activityEvents.forEach(event => {
        window.removeEventListener(event, resetTimer);
      });
    };
  }, [isUnlocked]);

  // Keyboard shortcut listener: Press '/' to focus and activate search
  useEffect(() => {
    if (!isUnlocked) return;

    const handleKeyDown = (e) => {
      // If any modal is open, do not intercept
      if (isAddModalOpen || isEditModalOpen || isChangePasswordOpen) return;

      // Ignore if user is already typing in an input, textarea, select, or contentEditable element
      const activeElement = document.activeElement;
      const isInputFocused =
        activeElement &&
        (activeElement.tagName === 'INPUT' ||
          activeElement.tagName === 'TEXTAREA' ||
          activeElement.tagName === 'SELECT' ||
          activeElement.isContentEditable);

      if (isInputFocused) return;

      // Check if '/' was pressed without modifier keys (Ctrl, Alt, Meta)
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (searchInputRef.current) {
          searchInputRef.current.focus();
          searchInputRef.current.select();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isUnlocked, isAddModalOpen, isEditModalOpen, isChangePasswordOpen]);

  // Decrypt records in-browser using Master Password
  const decryptedRecords = useMemo(() => {
    if (!isUnlocked || !masterPassword || !records) return [];

    const mapped = records
      .filter((r) => r.title !== '__MASTER_VERIFIER__')
      .map((r) => {
        try {
          return {
            id: r.id,
            title: decryptData(r.title, masterPassword),
            url: decryptData(r.url, masterPassword),
            username: decryptData(r.username, masterPassword),
            password: decryptData(r.password, masterPassword),
            isFavorite: r.isFavorite,
            createdAt: r.createdAt || null
          };
        } catch (e) {
          // If a row fails to decrypt, we don't crash, we just label it corrupted or bypass.
          console.error(`Could not decrypt row ${r.id}:`, e);
          return null;
        }
      })
      .filter(Boolean); // Filter out failed decryptions

    // Sort descending by creation timestamp: NEWEST / LATEST ALWAYS AT TOP (Position 1)
    return mapped.sort((a, b) => {
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      if (timeA && timeB) return timeB - timeA;
      if (timeB && !timeA) return 1;
      if (timeA && !timeB) return -1;
      return 0;
    });
  }, [records, masterPassword, isUnlocked]);

  // Handle local searching and dropdown filtering
  const filteredRecords = useMemo(() => {
    return decryptedRecords.filter((record) => {
      const query = searchQuery.toLowerCase();
      const matchSearch =
        record.title.toLowerCase().includes(query) ||
        record.username.toLowerCase().includes(query);

      let matchFilter = true;
      if (filterType === 'favorite') {
        matchFilter = record.isFavorite === true;
      } else if (filterType === 'unfavorite') {
        matchFilter = record.isFavorite === false;
      }

      return matchSearch && matchFilter;
    });
  }, [decryptedRecords, searchQuery, filterType]);

  const handleUnlock = (password) => {
    setMasterPassword(password);
    setIsUnlocked(true);
    showToast('Vault unlocked successfully!');
  };

  const handleLock = () => {
    setMasterPassword('');
    setIsUnlocked(false);
    showToast('Vault locked.');
  };

  const handleAddSuccess = (newDecryptedRecord) => {
    // Optimistic UI update: PREPEND so the newly added password appears at the TOP (first position)
    setRecords((prev) => {
      const encryptedRecord = {
        userId: user?.id,
        id: newDecryptedRecord.id,
        title: encryptData(newDecryptedRecord.title, masterPassword),
        url: encryptData(newDecryptedRecord.url, masterPassword),
        username: encryptData(newDecryptedRecord.username, masterPassword),
        password: encryptData(newDecryptedRecord.password, masterPassword),
        isFavorite: newDecryptedRecord.isFavorite,
        createdAt: newDecryptedRecord.createdAt || new Date().toISOString()
      };
      return prev ? [encryptedRecord, ...prev] : [encryptedRecord];
    });
    showToast('Password saved securely to top of vault!');
  };

  const handleEditClick = (decryptedRecord) => {
    setEditingRecord(decryptedRecord);
    setIsEditModalOpen(true);
  };

  const handleEditSuccess = (updatedDecryptedRecord) => {
    // Optimistic UI update
    setRecords((prev) => {
      if (!prev) return prev;
      return prev.map((r) => {
        if (r.id === updatedDecryptedRecord.id) {
          return {
            userId: user?.id,
            id: updatedDecryptedRecord.id,
            title: encryptData(updatedDecryptedRecord.title, masterPassword),
            url: encryptData(updatedDecryptedRecord.url, masterPassword),
            username: encryptData(updatedDecryptedRecord.username, masterPassword),
            password: encryptData(updatedDecryptedRecord.password, masterPassword),
            isFavorite: updatedDecryptedRecord.isFavorite
          };
        }
        return r;
      });
    });
    showToast('Password updated successfully.');
  };

  const handleToggleFavoriteSuccess = (recordId, nextFavoriteState) => {
    setRecords((prev) => {
      if (!prev) return prev;
      return prev.map((r) => {
        if (r.id === recordId) {
          return { ...r, isFavorite: nextFavoriteState };
        }
        return r;
      });
    });
    showToast(nextFavoriteState ? 'Added to favorites.' : 'Removed from favorites.');
  };

  const handlePasswordChangeSuccess = (newPassword, newRawRecords) => {
    setMasterPassword(newPassword);
    setRecords(newRawRecords);
    fetch('/api/passwords/recovery-backup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ masterPassword: newPassword }),
    }).catch(() => {});
    showToast('Vault password updated and re-encrypted successfully.');
  };

  const handleMasterResetSuccess = (newPassword, newRawRecords, preservedCount = 0) => {
    setMasterPassword(newPassword);
    if (Array.isArray(newRawRecords)) {
      setRecords(newRawRecords);
    }
    setIsUnlocked(true);
    showToast(
      preservedCount > 0
        ? `Master Password reset & ${preservedCount} saved password(s) unlocked!`
        : 'Master Password reset & Vault unlocked!'
    );
  };

  const handleDelete = async (recordId) => {
    if (!confirm('Are you sure you want to delete this password? This action cannot be undone.')) {
      return;
    }

    try {
      const res = await fetch(`/api/passwords?id=${recordId}`, {
        method: 'DELETE',
      });

      if (!res.ok) {
        throw new Error('Failed to delete password');
      }

      setRecords((prev) => (prev ? prev.filter((r) => r.id !== recordId) : prev));
      showToast('Password deleted successfully.', 'danger');
    } catch (err) {
      showToast('Failed to delete password.', 'danger');
    }
  };

  // If the vault is locked, display the Master Password Modal
  if (!isUnlocked) {
    return (
      <MasterPasswordModal
        records={records}
        onUnlock={handleUnlock}
        onResetSuccess={handleMasterResetSuccess}
        isLoadingRecords={isLoadingRecords}
      />
    );
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      
      {/* Header Panel */}
      <header style={{
        position: 'sticky',
        top: 0,
        zIndex: 40,
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
        borderBottom: '1px solid var(--header-border)',
        background: 'var(--header-bg)',
        transition: 'background 0.3s ease, border-color 0.3s ease'
      }}>
        <div className="container mobile-header-inner" style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '1rem 1.5rem',
          gap: '1rem'
        }}>
          {/* Logo & Vault Stats */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
            <a
              href={process.env.NEXT_PUBLIC_LAUNCHER_URL ? `${process.env.NEXT_PUBLIC_LAUNCHER_URL}/dashboard` : "https://devtech.cashms.in/dashboard"}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.75rem',
                textDecoration: 'none',
                cursor: 'pointer'
              }}
              title="Go to DevTech Launcher Dashboard"
            >
              <div className="btn-raised" style={{
                padding: '8px',
                borderRadius: '12px',
                backgroundColor: 'rgba(99, 102, 241, 0.12)',
                borderColor: 'rgba(99, 102, 241, 0.28)',
                color: 'var(--accent-primary)',
                boxShadow: '0 2px 10px 0 rgba(99, 102, 241, 0.2)'
              }}>
                <img 
                  src="https://jxechgirxrbrblyrrqmt.supabase.co/storage/v1/object/public/images/bb5b5ced-6b47-425c-aad2-065017342a96/1784962617063-account-recovery.png" 
                  alt="DevPass Logo" 
                  style={{ width: '22px', height: '22px', objectFit: 'contain', display: 'block' }}
                />
              </div>
              <div>
                <span style={{ fontSize: '1.3rem', fontWeight: '800', letterSpacing: '-0.025em', color: 'var(--text-primary)' }}>
                  DevPass
                </span>
                <span style={{ display: 'block', fontSize: '0.65rem', color: 'var(--accent-success)', fontWeight: '700', letterSpacing: '0.06em', textTransform: 'uppercase', marginTop: '1px' }}>
                  Vault Active
                </span>
              </div>
            </a>

            {/* Saved Passwords Count Badge */}
            <div
              onClick={() => {
                if (searchQuery || filterType !== 'all') {
                  setSearchQuery('');
                  setFilterType('all');
                }
              }}
              className="header-vault-count-badge"
              style={{
                cursor: (searchQuery || filterType !== 'all') ? 'pointer' : 'default',
              }}
              title={
                searchQuery || filterType !== 'all'
                  ? `Filtered: showing ${filteredRecords.length} of ${decryptedRecords.length} saved passwords (click to show all)`
                  : `Total ${decryptedRecords.length} saved ${decryptedRecords.length === 1 ? 'password' : 'passwords'} in vault`
              }
            >
              <div style={{
                width: '20px',
                height: '20px',
                borderRadius: '6px',
                backgroundColor: 'rgba(99, 102, 241, 0.12)',
                color: 'var(--accent-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}>
                <Key size={12} />
              </div>
              <span style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <strong style={{
                  color: 'var(--accent-primary)',
                  fontWeight: '800',
                  fontSize: '0.9rem'
                }}>
                  {isLoadingRecords && records === null ? '...' : decryptedRecords.length}
                </strong>
                <span className="count-label-desktop" style={{ color: 'var(--text-secondary)' }}>
                  {decryptedRecords.length === 1 ? 'Saved Password' : 'Saved Passwords'}
                </span>
                <span className="count-label-mobile" style={{ color: 'var(--text-secondary)' }}>
                  Saved
                </span>
              </span>
            </div>
          </div>

          {/* User controls with 3D Theme Switcher */}
          <div className="header-controls-group" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <ThemeToggle size="small" />
            
            <button
              onClick={() => setIsChangePasswordOpen(true)}
              className="btn-raised"
              style={{
                padding: '0.55rem 0.95rem',
                fontSize: '0.82rem',
                gap: '0.4rem'
              }}
              title="Change Vault Password"
            >
              <Key size={14} />
              <span className="btn-responsive-text">Change Password</span>
            </button>

            <button
              onClick={handleLock}
              className="btn-raised"
              style={{
                padding: '0.55rem 0.95rem',
                fontSize: '0.82rem',
                gap: '0.4rem'
              }}
              title="Lock Vault"
            >
              <ShieldCheck size={14} />
              <span className="btn-responsive-text">Lock Vault</span>
            </button>

            <div style={{
              borderLeft: '1px solid var(--glass-border)',
              paddingLeft: '0.75rem',
              display: 'flex',
              alignItems: 'center'
            }}>
              <UserButton />
            </div>
          </div>
        </div>
      </header>

      {/* Main Dashboard Workspace */}
      <main style={{ flex: 1, position: 'relative', zIndex: 10 }}>
        <div className="container">
          
          {/* Toolbar Search and Filters */}
          <div className="glass-card toolbar-wrapper" style={{
            padding: '1.25rem 1.5rem',
            marginBottom: '2rem',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '1rem',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}>
            <div className="glass-glare"></div>

            {/* Left side filters */}
            <div className="toolbar-search-filter-group" style={{ display: 'flex', flex: 1, minWidth: '260px', gap: '1rem', flexWrap: 'wrap', position: 'relative', zIndex: 10 }}>
              {/* Search input with '/' shortcut trigger */}
              <div className="inset-input-wrapper toolbar-search-input" style={{ flex: 2, minWidth: '180px' }}>
                <span style={{ paddingLeft: '1rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center' }}>
                  <Search size={18} />
                </span>
                <input
                  ref={searchInputRef}
                  type="text"
                  className="inset-input"
                  placeholder="Search by title or username..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      if (searchQuery) {
                        setSearchQuery('');
                      } else {
                        searchInputRef.current?.blur();
                      }
                    }
                  }}
                  style={{ paddingLeft: '0.5rem', paddingRight: '0.5rem' }}
                />

                {/* Clear (Esc) and '/' shortcut badge */}
                <div style={{ display: 'flex', alignItems: 'center', paddingRight: '0.65rem', gap: '0.35rem' }}>
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        searchInputRef.current?.focus();
                      }}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--text-muted)',
                        cursor: 'pointer',
                        padding: '3px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: '6px',
                        transition: 'color 0.15s ease'
                      }}
                      title="Clear search (Esc)"
                    >
                      <X size={15} />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      searchInputRef.current?.focus();
                      searchInputRef.current?.select();
                    }}
                    className="search-shortcut-badge"
                    title="Press '/' on keyboard to search"
                  >
                    /
                  </button>
                </div>
              </div>

              {/* Favorites dropdown filter */}
              <div className="toolbar-filter-select" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <select
                  value={filterType}
                  onChange={(e) => setFilterType(e.target.value)}
                  className="dropdown-skeuo"
                  style={{ minWidth: '130px', width: '100%', cursor: 'pointer' }}
                >
                  <option value="all">All Items</option>
                  <option value="favorite">Favorites</option>
                  <option value="unfavorite">Unfavorites</option>
                </select>
              </div>
            </div>

            {/* Right side add password action */}
            <div className="toolbar-add-btn" style={{ position: 'relative', zIndex: 10 }}>
              <button
                onClick={() => setIsAddModalOpen(true)}
                className="btn-raised btn-accent"
                style={{
                  padding: '0.75rem 1.5rem',
                  fontSize: '0.9rem',
                  gap: '0.5rem',
                  width: '100%'
                }}
              >
                <Plus size={18} />
                <span>Add Password</span>
              </button>
            </div>
          </div>

          {/* Records Grid */}
          {isLoadingRecords && records === null ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '6rem 0', gap: '1rem' }}>
              <Loader2 size={36} className="animate-spin" style={{ color: 'var(--accent-primary)', animation: 'spin 1s linear infinite' }} />
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.95rem' }}>Loading secure vault credentials...</p>
            </div>
          ) : filteredRecords.length === 0 ? (
            <div className="glass-card" style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '5rem 2rem',
              textAlign: 'center',
              gap: '1rem'
            }}>
              <div className="glass-glare"></div>
              <div style={{
                color: 'var(--text-muted)',
                padding: '1.25rem',
                borderRadius: '50%',
                backgroundColor: 'var(--glass-bg)',
                border: '1px solid var(--glass-border)',
                boxShadow: 'var(--shadow-skeuo-raised)',
                display: 'inline-flex'
              }}>
                <Shield size={36} />
              </div>
              <h3 style={{ fontSize: '1.35rem', fontWeight: '700', color: 'var(--text-primary)', letterSpacing: '-0.01em' }}>
                {searchQuery ? 'No Results Found' : 'Vault is Empty'}
              </h3>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.92rem', maxWidth: '400px', lineHeight: 1.5 }}>
                {searchQuery 
                  ? 'No records match your query. Try checking your spelling or adjusting the dropdown filter.' 
                  : 'Start storing your credentials securely! Click "Add Password" above to create your first encrypted record.'}
              </p>
              {!searchQuery && (
                <button
                  onClick={() => setIsAddModalOpen(true)}
                  className="btn-raised btn-accent"
                  style={{ marginTop: '0.5rem', padding: '0.75rem 1.5rem', fontSize: '0.88rem' }}
                >
                  Create Record
                </button>
              )}
            </div>
          ) : (
            <div
              className="passwords-grid"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
                gap: '1.5rem',
                alignItems: 'stretch'
              }}
            >
              {filteredRecords.map((record) => (
                <PasswordCard
                  key={record.id}
                  record={record}
                  masterPassword={masterPassword}
                  onEditClick={handleEditClick}
                  onDeleteClick={handleDelete}
                  onToggleFavorite={handleToggleFavoriteSuccess}
                />
              ))}
            </div>
          )}

        </div>
      </main>

      {/* Modals & Dialog overlays */}
      <AddPasswordModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        masterPassword={masterPassword}
        onAddSuccess={handleAddSuccess}
      />

      <EditPasswordModal
        isOpen={isEditModalOpen}
        onClose={() => {
          setIsEditModalOpen(false);
          setEditingRecord(null);
        }}
        record={editingRecord}
        masterPassword={masterPassword}
        onEditSuccess={handleEditSuccess}
      />

      <ChangeMasterPasswordModal
        isOpen={isChangePasswordOpen}
        onClose={() => setIsChangePasswordOpen(false)}
        masterPassword={masterPassword}
        decryptedRecords={decryptedRecords}
        onPasswordChangeSuccess={handlePasswordChangeSuccess}
      />

      {/* Toast Alert Popups */}
      {toast && (
        <div className={`alert-popup ${toast.type === 'danger' ? 'danger' : ''}`}>
          {toast.type === 'danger' ? <AlertCircle size={18} /> : <ShieldCheck size={18} />}
          <span style={{ fontSize: '0.9rem', fontWeight: '500' }}>{toast.message}</span>
        </div>
      )}

      {/* Extra styles */}
      <style jsx global>{`
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
        .animate-spin {
          animation: spin 1s linear infinite;
        }
      `}</style>
    </div>
  );
}
