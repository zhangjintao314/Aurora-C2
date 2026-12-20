import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '../api';
import { useToast } from '../context/ToastContext';
import type { Customer } from '../types';
import { Button, ConfirmDialog, EmptyState, ErrorBanner, Field, LoadingPanel, Modal, PageHeader } from '../components/ui';
import { Icon } from '../components/Icon';
import { errorMessage, formatDate } from '../utils';

interface CustomerFormState {
  id?: string;
  name: string;
  notes: string;
}

export function CustomersPage() {
  const { toast } = useToast();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<CustomerFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [customerToDelete, setCustomerToDelete] = useState<Customer | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.listCustomers();
      setCustomers(result.items);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate() {
    setSaveError(null);
    setForm({ name: '', notes: '' });
  }

  function openEdit(customer: Customer) {
    setSaveError(null);
    setForm({ id: customer.id, name: customer.name, notes: customer.notes ?? '' });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || saving) return;
    setSaveError(null);
    const name = form.name.trim();
    if (!name) {
      setSaveError('Customer name is required.');
      return;
    }
    setSaving(true);
    try {
      if (form.id) {
        const response = await api.updateCustomer(form.id, { name, notes: form.notes.trim() });
        setCustomers((current) => current.map((item) => (item.id === response.customer.id ? response.customer : item)));
        toast({ kind: 'success', title: 'Customer updated', message: response.customer.name });
      } else {
        const response = await api.createCustomer({ name, notes: form.notes.trim() });
        setCustomers((current) => [response.customer, ...current]);
        toast({ kind: 'success', title: 'Customer created', message: response.customer.name });
      }
      setForm(null);
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!customerToDelete || deletePending) return;
    setDeletePending(true);
    setDeleteError(null);
    try {
      await api.deleteCustomer(customerToDelete.id);
      setCustomers((current) => current.filter((item) => item.id !== customerToDelete.id));
      toast({ kind: 'success', title: 'Customer deleted', message: customerToDelete.name });
      setCustomerToDelete(null);
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeletePending(false);
    }
  }

  return (
    <div className="page customers-page">
      <PageHeader
        title="Customers"
        description="Tenant records used to scope licenses, agents and users. Customers with assigned resources cannot be deleted."
        actions={
          <>
            <Button variant="secondary" onClick={() => void load()} loading={loading}>
              {!loading && <Icon name="refresh" size={15} />}
              Refresh
            </Button>
            <Button variant="primary" onClick={openCreate}>
              <Icon name="plus" size={15} />
              New customer
            </Button>
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      <section className="card table-card">
        <div className="card-header">
          <div>
            <h3>Customer records</h3>
            <p className="card-subtitle">
              {customers.length} {customers.length === 1 ? 'customer' : 'customers'} configured.
            </p>
          </div>
        </div>

        {loading && customers.length === 0 ? (
          <LoadingPanel label="Loading customers…" />
        ) : customers.length === 0 && !loading ? (
          <EmptyState
            title="No customers yet"
            message="Create a customer to scope licenses, agents and users to a tenant."
            action={
              <Button variant="primary" onClick={openCreate}>
                <Icon name="plus" size={15} />
                New customer
              </Button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table compact customers-table">
              <caption className="sr-only">Customer records</caption>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Notes</th>
                  <th scope="col">Created</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((customer) => (
                  <tr key={customer.id}>
                    <td>
                      <span className="primary-cell">{customer.name}</span>
                      <span className="secondary-cell mono">{customer.id}</span>
                    </td>
                    <td>
                      <span className="customer-notes" title={customer.notes || undefined}>
                        {customer.notes || '—'}
                      </span>
                    </td>
                    <td className="nowrap">{formatDate(customer.createdAt)}</td>
                    <td>
                      <div className="row-actions">
                        <Button variant="ghost" size="sm" onClick={() => openEdit(customer)} title={`Edit ${customer.name}`}>
                          <Icon name="edit" size={14} />
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="danger-text"
                          onClick={() => {
                            setDeleteError(null);
                            setCustomerToDelete(customer);
                          }}
                          title={`Delete ${customer.name}`}
                        >
                          <Icon name="trash" size={14} />
                          Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        open={Boolean(form)}
        title={form?.id ? 'Edit customer' : 'New customer'}
        onClose={() => {
          if (!saving) {
            setForm(null);
            setSaveError(null);
          }
        }}
        size="md"
      >
        {form && (
          <form className="form-stack" onSubmit={(event) => void handleSubmit(event)}>
            <Field label="Name" htmlFor="customer-name">
              <input
                id="customer-name"
                className="input"
                type="text"
                value={form.name}
                onChange={(event) => {
                  setForm({ ...form, name: event.target.value });
                  if (saveError) setSaveError(null);
                }}
                placeholder="Acme Corporation"
                maxLength={120}
                disabled={saving}
                required
              />
            </Field>
            <Field label="Notes (optional)" htmlFor="customer-notes">
              <textarea
                id="customer-notes"
                className="input textarea"
                value={form.notes}
                onChange={(event) => {
                  setForm({ ...form, notes: event.target.value });
                  if (saveError) setSaveError(null);
                }}
                placeholder="Account contacts, billing references or scope notes."
                rows={4}
                disabled={saving}
              />
            </Field>
            {saveError && <ErrorBanner message={saveError} />}
            <div className="modal-actions">
              <Button
                variant="secondary"
                disabled={saving}
                onClick={() => {
                  setForm(null);
                  setSaveError(null);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={saving}>
                {saving ? 'Saving…' : form.id ? 'Save changes' : 'Create customer'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(customerToDelete)}
        title="Delete customer"
        message={
          <>
            Delete <strong>{customerToDelete?.name}</strong>? Customers with users, licenses or agents assigned cannot be
            deleted.
          </>
        }
        confirmLabel="Delete customer"
        pending={deletePending}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (!deletePending) {
            setCustomerToDelete(null);
            setDeleteError(null);
          }
        }}
      />
    </div>
  );
}
