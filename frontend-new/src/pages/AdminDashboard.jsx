import React, { useEffect, useState } from "react";

import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
  Treemap,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
} from "recharts";
import "./AdminDashboard.css";
import AdminOrders from "../components/admin/AdminOrders";
import AdminMessages from "../components/admin/AdminMessages";
import AdminFeedback from "../components/admin/AdminFeedback";
import {
  getCanonicalCategory,
  getCategoryId,
  getCategoryName,
  PRODUCT_CATEGORIES,
} from "../data/categories";

const API = "/api/v1";

const CHART_COLORS = [
  "#7000c8",
  "#16a085",
  "#f39c12",
  "#e74c3c",
  "#3498db",
  "#9b59b6",
];

const emptyProduct = {
  name: "",
  description: "",
  price: "",
  category: "",
  stock_quantity: "",
  image_url: "",
};

const CSV_HEADERS = [
  "name",
  "description",
  "price",
  "category",
  "stock_quantity",
  "image_url",
];

// Parse CSV rows, including commas inside quoted values.
function parseCSV(text) {
  const rows = [];
  let row = [];
  let value = "";
  let insideQuotes = false;

  const input = text.replace(/^\uFEFF/, "");

  for (let i = 0; i < input.length; i++) {
    const char = input[i];

    if (char === '"' && insideQuotes && input[i + 1] === '"') {
      value += '"';
      i++;
    } else if (char === '"') {
      insideQuotes = !insideQuotes;
    } else if (char === "," && !insideQuotes) {
      row.push(value.trim());
      value = "";
    } else if (
      (char === "\n" || char === "\r") &&
      !insideQuotes
    ) {
      if (char === "\r" && input[i + 1] === "\n") {
        i++;
      }

      row.push(value.trim());

      if (row.some((cell) => cell !== "")) {
        rows.push(row);
      }

      row = [];
      value = "";
    } else {
      value += char;
    }
  }

  if (insideQuotes) {
    throw new Error("CSV has an unclosed quotation mark.");
  }

  row.push(value.trim());

  if (row.some((cell) => cell !== "")) {
    rows.push(row);
  }

  return rows;
}

function isValidImageURL(value) {
  if (!value) return true;

  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export default function AdminDashboard({ fullName, onLogout }) {
  const [section, setSection] = useState("Dashboard");
  const [reportCharts, setReportCharts] = useState({});
  const [reportChartsLoading, setReportChartsLoading] = useState(false);
  const [reportChartsError, setReportChartsError] = useState("");

  const [theme, setTheme] = useState(
    () => localStorage.getItem("techlite_theme") || "light"
  );

  const [products, setProducts] = useState([]);
  const [customers, setCustomers] = useState([]);

  const [analyticsData, setAnalyticsData] = useState(null);
  const [analyticsError, setAnalyticsError] = useState("");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [failedNotifications, setFailedNotifications] = useState([]);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [retryingOrderId, setRetryingOrderId] = useState(null);

  const [activityNotifications, setActivityNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState("");
  const [updatingNotificationId, setUpdatingNotificationId] = useState(null);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyProduct);
  const [saving, setSaving] = useState(false);

  const [bulkUploading, setBulkUploading] = useState(false);
  const [bulkProgress, setBulkProgress] = useState("");

  const token = () => localStorage.getItem("access_token");
async function loadReportCharts() {
  setReportChartsLoading(true);
  setReportChartsError("");

  try {
    const types = ["products", "customers", "orders", "sales"];

    const results = await Promise.all(
      types.map(async (type) => {
        const response = await fetch(
          `${API}/admin/reports/${type}/chart`,
          {
            headers: {
              Authorization: `Bearer ${token()}`,
            },
          }
        );

        if (!response.ok) {
          throw new Error(`Unable to load ${type} chart.`);
        }

        const blob = await response.blob();

        return [type, URL.createObjectURL(blob)];
      })
    );

    Object.values(reportCharts).forEach((url) => {
      URL.revokeObjectURL(url);
    });

    setReportCharts(Object.fromEntries(results));
  } catch (err) {
    setReportChartsError(
      err.message || "Unable to load chart images."
    );
  } finally {
    setReportChartsLoading(false);
  }
}
  async function downloadReport(reportType, format) {
  try {
    const response = await fetch(
      `${API}/admin/reports/${reportType}/${format}`,
      {
        headers: {
          Authorization: `Bearer ${token()}`,
        },
      }
    );

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.detail || "Report download failed.");
    }

    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = `${reportType}_report.${
      format === "excel" ? "xlsx" : "pdf"
    }`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  } catch (error) {
    alert(error.message || "Unable to download report.");
  }
}

  useEffect(() => {
    localStorage.setItem("techlite_theme", theme);
  }, [theme]);

  async function loadData() {
    setLoading(true);
    setError("");

    try {
      const [
        productResponse,
        customerResponse,
        analyticsResponse,
      ] = await Promise.all([
        fetch(`${API}/products/admin/all`, { headers: { Authorization: `Bearer ${token()}` } }),

        fetch(`${API}/auth/admin/users`, {
          headers: {
            Authorization: `Bearer ${token()}`,
          },
        }),

        fetch(`${API}/admin/analytics/overview`, {
          headers: {
            Authorization: `Bearer ${token()}`,
          },
        }),
      ]);

      if (!productResponse.ok) {
        throw new Error("Unable to load products.");
      }

      const productData = await productResponse.json();

      setProducts(
        Array.isArray(productData) ? productData : []
      );

      if (customerResponse.ok) {
        const customerData = await customerResponse.json();

        setCustomers(
          Array.isArray(customerData) ? customerData : []
        );
      } else {
        setCustomers([]);
      }

      if (analyticsResponse.ok) {
        const analytics = await analyticsResponse.json();

        setAnalyticsData(analytics);
        setAnalyticsError("");
      } else {
        setAnalyticsData(null);

        setAnalyticsError(
          "Unable to load analytics. Please check the admin login and analytics API."
        );
      }
    } catch (err) {
      setError(
        err.message || "Unable to load dashboard data."
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  async function loadFailedNotifications() {
    setNotificationsLoading(true);

    try {
      const response = await fetch(
        `${API}/payments/notifications/failed`,
        {
          headers: {
            Authorization: `Bearer ${token()}`,
          },
        }
      );

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          data?.detail || "Unable to load failed notifications."
        );
      }

      setFailedNotifications(
        Array.isArray(data?.notifications)
          ? data.notifications
          : []
      );
    } catch (err) {
      setError(err.message || "Unable to load notifications.");
    } finally {
      setNotificationsLoading(false);
    }
  }

  async function loadActivityNotifications() {
    setActivityLoading(true);
    setActivityError("");

    try {
      const response = await fetch(
        `${API}/admin/notifications/`,
        {
          headers: {
            Authorization: `Bearer ${token()}`,
          },
        }
      );

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          data?.detail || "Unable to load activity notifications."
        );
      }

      setActivityNotifications(
        Array.isArray(data?.items) ? data.items : []
      );

      setUnreadCount(Number(data?.unread_count || 0));
    } catch (err) {
      setActivityError(
        err.message || "Unable to load activity notifications."
      );
    } finally {
      setActivityLoading(false);
    }
  }

  async function markActivityNotificationRead(notificationId) {
    setUpdatingNotificationId(notificationId);
    setActivityError("");

    try {
      const response = await fetch(
        `${API}/admin/notifications/${encodeURIComponent(notificationId)}/read`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${token()}`,
          },
        }
      );

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          data?.detail || "Unable to update notification."
        );
      }

      await loadActivityNotifications();
    } catch (err) {
      setActivityError(
        err.message || "Unable to update notification."
      );
    } finally {
      setUpdatingNotificationId(null);
    }
  }

  async function markAllActivityNotificationsRead() {
    setActivityError("");

    try {
      const response = await fetch(
        `${API}/admin/notifications/read-all`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${token()}`,
          },
        }
      );

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          data?.detail || "Unable to mark notifications as read."
        );
      }

      await loadActivityNotifications();
    } catch (err) {
      setActivityError(
        err.message || "Unable to mark notifications as read."
      );
    }
  }

  async function retryNotification(orderId) {
    setRetryingOrderId(orderId);
    setError("");
    setNotice("");

    try {
      const response = await fetch(
        `${API}/payments/notifications/${encodeURIComponent(orderId)}/retry`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token()}`,
          },
        }
      );

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          data?.detail || "Unable to retry notification."
        );
      }

      setNotice(data?.message || "Retry request completed.");
      await loadFailedNotifications();
    } catch (err) {
      setError(err.message || "Unable to retry notification.");
    } finally {
      setRetryingOrderId(null);
    }
  }
  function openAddForm() {
    setEditingId(null);
    setForm({ ...emptyProduct });
    setError("");
    setNotice("");
    setShowForm(true);
  }

  function openEditForm(product) {
    setEditingId(product.id);

    setForm({
      name: product.name ?? "",
      description: product.description ?? "",
      price: String(product.price ?? ""),
      category: getCanonicalCategory(product.category),
      stock_quantity: String(
        product.stock_quantity ?? ""
      ),
      image_url: product.image_url ?? "",
    });

    setError("");
    setNotice("");
    setShowForm(true);
  }

  function updateField(event) {
    const { name, value } = event.target;

    setForm((previous) => ({
      ...previous,
      [name]: value,
    }));
  }

  async function saveProduct(event) {
    event.preventDefault();

    setError("");
    setNotice("");

    const price = Number(form.price);
    const stock = Number(form.stock_quantity);

    if (!form.name.trim()) {
      setError("Product name is required.");
      return;
    }

    if (
      form.price.trim() === "" ||
      !Number.isFinite(price) ||
      price < 0
    ) {
      setError("Enter a valid non-negative price.");
      return;
    }

    if (
      form.stock_quantity.trim() === "" ||
      !Number.isInteger(stock) ||
      stock < 0
    ) {
      setError(
        "Stock quantity must be a non-negative whole number."
      );
      return;
    }

    if (!form.category) {
      setError("Please select a category.");
      return;
    }

    if (!isValidImageURL(form.image_url.trim())) {
      setError(
        "Image URL must start with http:// or https://."
      );
      return;
    }

    const payload = {
      name: form.name.trim(),
      description: form.description.trim(),
      price,
      category: form.category,
      stock_quantity: stock,
      image_url: form.image_url.trim() || null,
    };

    setSaving(true);

    try {
      const response = await fetch(
        editingId
          ? `${API}/products/${editingId}`
          : `${API}/products/`,
        {
          method: editingId ? "PUT" : "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token()}`,
          },
          body: JSON.stringify(payload),
        }
      );

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        const detail = data?.detail;

        const message = Array.isArray(detail)
          ? detail.map((item) => item.msg).join(", ")
          : detail;

        throw new Error(
          message ||
            `Unable to ${
              editingId ? "update" : "create"
            } product.`
        );
      }

      setShowForm(false);
      setForm({ ...emptyProduct });
      setEditingId(null);

      setNotice(
        editingId
          ? "Product updated successfully."
          : "Product added successfully."
      );

      await loadData();
    } catch (err) {
      setError(err.message || "Unable to save product.");
    } finally {
      setSaving(false);
    }
  }

  async function handleBulkUpload(event) {
    const file = event.target.files?.[0];

    if (!file) return;

    setError("");
    setNotice("");
    setBulkProgress("");

    if (!file.name.toLowerCase().endsWith(".csv")) {
      setError("Please select a CSV file.");
      event.target.value = "";
      return;
    }

    if (!token()) {
      setError(
        "Your login session is missing. Please log in again."
      );
      event.target.value = "";
      return;
    }

    setBulkUploading(true);

    try {
      const text = await file.text();
      const parsedRows = parseCSV(text);

      if (parsedRows.length < 2) {
        throw new Error(
          "The CSV file does not contain product rows."
        );
      }

      const headers = parsedRows[0].map((header) =>
        header.trim().toLowerCase()
      );

      const missingHeaders = CSV_HEADERS.filter(
        (header) => !headers.includes(header)
      );

      if (missingHeaders.length > 0) {
        throw new Error(
          `Missing CSV columns: ${missingHeaders.join(", ")}`
        );
      }

      const rows = parsedRows.slice(1).map((values) => {
        const row = {};

        headers.forEach((header, index) => {
          row[header] = values[index] ?? "";
        });

        return row;
      });

      if (rows.length > 50) {
        throw new Error(
          "Please upload a maximum of 50 products in one CSV file."
        );
      }

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];

        const price = Number(row.price);
        const stock = Number(row.stock_quantity);

        if (!row.name.trim()) {
          throw new Error(
            `Row ${i + 2}: Product name is required.`
          );
        }

        if (
          row.price.trim() === "" ||
          !Number.isFinite(price) ||
          price < 0
        ) {
          throw new Error(
            `Row ${i + 2}: Invalid product price.`
          );
        }

        if (
          row.stock_quantity.trim() === "" ||
          !Number.isInteger(stock) ||
          stock < 0
        ) {
          throw new Error(
            `Row ${i + 2}: Stock must be a whole number of 0 or more.`
          );
        }

        if (!row.category.trim()) {
          throw new Error(
            `Row ${i + 2}: Category is required.`
          );
        }

        if (!isValidImageURL(row.image_url.trim())) {
          throw new Error(
            `Row ${i + 2}: Image URL must start with http:// or https://.`
          );
        }
      }

      const duplicateNames = new Set();
      const namesInFile = new Set();

      for (const row of rows) {
        const normalizedName = row.name
          .trim()
          .toLowerCase();

        if (namesInFile.has(normalizedName)) {
          duplicateNames.add(row.name.trim());
        }

        namesInFile.add(normalizedName);
      }

      if (duplicateNames.size > 0) {
        throw new Error(
          `Duplicate product names in CSV: ${Array.from(
            duplicateNames
          ).join(", ")}`
        );
      }

      const confirmed = window.confirm(
        `You are about to add ${rows.length} products to the live store. Continue?`
      );

      if (!confirmed) return;

      let added = 0;
      const failed = [];

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];

        setBulkProgress(
          `Uploading product ${i + 1} of ${rows.length}: ${row.name}`
        );

        const payload = {
          name: row.name.trim(),
          description: row.description.trim(),
          price: Number(row.price),
          category: getCanonicalCategory(
            row.category.trim()
          ),
          stock_quantity: Number(row.stock_quantity),
          image_url: row.image_url.trim() || null,
        };

        try {
          const response = await fetch(
            `${API}/products/`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token()}`,
              },
              body: JSON.stringify(payload),
            }
          );

          const data = await response.json().catch(() => null);

          if (!response.ok) {
            const detail = data?.detail;

            const message = Array.isArray(detail)
              ? detail.map((item) => item.msg).join(", ")
              : detail;

            throw new Error(
              message || `HTTP ${response.status}`
            );
          }

          added++;
        } catch (err) {
          failed.push(`${row.name}: ${err.message}`);
        }
      }

      await loadData();

      setNotice(
        `Bulk upload finished: ${added} products added, ${failed.length} failed.`
      );

      if (failed.length > 0) {
        setError(
          "Some products failed: " +
            failed.slice(0, 5).join(" | ")
        );
      }
    } catch (err) {
      setError(err.message || "Unable to upload CSV.");
    } finally {
      setBulkUploading(false);
      setBulkProgress("");
      event.target.value = "";
    }
  }

  async function archiveProduct(product) {
    const confirmed = window.confirm(
      `Archive "${product.name}"? It will no longer appear in the customer store.`
    );

    if (!confirmed) return;

    setError("");
    setNotice("");

    try {
      const response = await fetch(
        `${API}/products/${product.id}/archive`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token()}`,
          },
        }
      );

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(data?.detail || "Unable to archive product.");
      }

      setNotice(data?.message || "Product archived successfully.");
      await loadData();
    } catch (err) {
      setError(err.message || "Unable to archive product.");
    }
  }

  async function restoreProduct(product) {
    const confirmed = window.confirm(
      `Restore "${product.name}" to the customer store?`
    );

    if (!confirmed) return;

    setError("");
    setNotice("");

    try {
      const response = await fetch(
        `${API}/products/${product.id}/restore`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token()}`,
          },
        }
      );

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(data?.detail || "Unable to restore product.");
      }

      setNotice(data?.message || "Product restored successfully.");
      await loadData();
    } catch (err) {
      setError(err.message || "Unable to restore product.");
    }
  }
  async function deleteProduct(product) {
    const confirmed = window.confirm(
      `Are you sure you want to delete "${product.name}"?`
    );

    if (!confirmed) return;

    setError("");
    setNotice("");

    try {
      const response = await fetch(
        `${API}/products/${product.id}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${token()}`,
          },
        }
      );

      if (!response.ok) {
        const data = await response.json().catch(() => null);
        const detail = data?.detail;

        throw new Error(
          (typeof detail === "string" && detail) ||
            "Unable to delete product."
        );
      }

      setNotice("Product deleted successfully.");

      await loadData();
    } catch (err) {
      setError(err.message || "Unable to delete product.");
    }
  }

  const menuItems = [
    ["Dashboard", "▦"],
    ["Orders", "🛒"],
    ["Categories", "☷"],
    ["Products", "⬡"],
    ["Archived Products", "▣"],
    ["Customers", "♟"],
    ["Messages", "✉"],
    ["Feedback", "⭐"],
    ["Reports & Export", "📊"],
    ["Notifications", "🔔"],
    ["Settings", "⚙"],
  ];

  const activeProducts = products.filter(
    (product) => !product.is_archived
  );

  const archivedProducts = products.filter(
    (product) => product.is_archived
  );

  const displayedProducts =
    section === "Archived Products" ? archivedProducts : activeProducts;
  const categorySummaries = PRODUCT_CATEGORIES.map(
    (category) => ({
      ...category,
      productCount: activeProducts.filter(
        (product) =>
          getCategoryId(product.category) === category.id
      ).length,
    })
  );

  // Chart data
  const monthly = analyticsData?.monthly || [];
  const orderStatus = analyticsData?.order_status || [];
  const topProducts = analyticsData?.top_products || [];
  const lowStock = analyticsData?.low_stock_products || [];
  const inventoryHealth = analyticsData?.inventory_health || [];
  const categoryStock = analyticsData?.category_stock || [];

  const chartCardStyle = {
    padding: "20px",
    minWidth: 0,
  };

  const chartTitleStyle = {
    marginTop: 0,
    marginBottom: "18px",
    fontSize: "17px",
    fontWeight: "600",
  };

  return (
    <div className="admin-layout" data-theme={theme}>
      <aside className="admin-sidebar">
        <div className="admin-brand">
          Tech<span>Lite</span>
        </div>

        <nav className="admin-menu">
          {menuItems.map(([label, symbol]) => (
            <button
              key={label}
              className={
                section === label ? "selected" : ""
              }
              onClick={() => {
                setSection(label);
                setShowForm(false);
                setError("");
                setNotice("");

                if (label === "Notifications") {
                  loadFailedNotifications();
                  loadActivityNotifications();
                }
               if (label === "Reports & Export") {
  loadReportCharts();
}
              }}
            >
              <span>{symbol}</span>
              {label}
            </button>
          ))}
        </nav>

        <button
          className="admin-logout"
          onClick={onLogout}
        >
          ⇥ Logout
        </button>
      </aside>

      <main className="admin-main">
        <header className="admin-topbar">
          <div>
            <h1>{section}</h1>
            <p>
              Welcome back, {fullName || "Administrator"}
            </p>
          </div>

          <button
            className="admin-refresh"
            onClick={loadData}
          >
            Refresh data
          </button>
        </header>

        {error && (
          <div className="admin-error">{error}</div>
        )}

        {notice && (
          <div className="admin-notice">{notice}</div>
        )}

        {loading ? (
          <p>Loading dashboard data...</p>
        ) : (
          <>
            {/* Main Summary Cards */}
            <div className="admin-stats">
              <article className="admin-stat">
                <span className="stat-icon">▣</span>
                <div>
                  <p>Total Products</p>
                  <strong>{activeProducts.length}</strong>
                </div>
              </article>

              <article className="admin-stat">
                <span className="stat-icon">♟</span>
                <div>
                  <p>Registered Accounts</p>
                  <strong>{customers.length}</strong>
                </div>
              </article>

              <article className="admin-stat">
                <span className="stat-icon">₹</span>
                <div>
                  <p>Inventory Value</p>
                  <strong>
                    ₹
                    {activeProducts
                      .reduce(
                        (sum, item) =>
                          sum +
                          Number(item.price || 0) *
                            Number(item.stock_quantity || 0),
                        0
                      )
                      .toLocaleString("en-IN")}
                  </strong>
                </div>
              </article>
            </div>

            {/* =====================================
                DASHBOARD ANALYTICS
            ===================================== */}

            {section === "Dashboard" && (
              <section
                style={{
                  margin: "22px 0",
                  display: "grid",
                  gap: "20px",
                }}
              >
                {analyticsError && (
                  <div
                    className="admin-error"
                    role="alert"
                  >
                    {analyticsError}
                  </div>
                )}

                {!analyticsData ? (
                  !analyticsError && (
                    <div
                      className="admin-panel"
                      style={{ padding: "20px" }}
                    >
                      Loading analytics...
                    </div>
                  )
                ) : (
                  <>
                    {/* Analytics Summary */}
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns:
                          "repeat(auto-fit, minmax(170px, 1fr))",
                        gap: "14px",
                      }}
                    >
                      {[
                        [
                          "Total Orders",
                          analyticsData.summary?.total_orders ?? 0,
                        ],
                        [
                          "Order Value",
                          `₹${Number(
                            analyticsData.summary?.total_order_value ?? 0
                          ).toLocaleString("en-IN", {
                            maximumFractionDigits: 2,
                          })}`,
                        ],
                        [
                          "Cancelled Orders",
                          analyticsData.summary?.cancelled_orders ?? 0,
                        ],
                        [
                          "Low Stock Products",
                          analyticsData.summary?.low_stock_count ?? 0,
                        ],
                      ].map(([label, value]) => (
                        <article
                          className="admin-stat"
                          key={label}
                        >
                          <div>
                            <p>{label}</p>
                            <strong>{value}</strong>
                          </div>
                        </article>
                      ))}
                    </div>

                    {/* Monthly Orders and Monthly Order Value */}
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns:
                          "repeat(auto-fit, minmax(280px, 1fr))",
                        gap: "18px",
                      }}
                    >
                      <article
                        className="admin-panel"
                        style={chartCardStyle}
                      >
                        <h3 style={chartTitleStyle}>
                          Monthly Orders
                        </h3>

                        {monthly.length > 0 ? (
                          <ResponsiveContainer
                            width="100%"
                            height={260}
                          >
                            <AreaChart data={monthly}>
  <CartesianGrid strokeDasharray="3 3" />
  <XAxis dataKey="month" />
  <YAxis allowDecimals={false} />
  <Tooltip />
  <Area
    type="monotone"
    dataKey="orders"
    name="Orders"
    stroke="#7000c8"
    fill="#7000c8"
    fillOpacity={0.25}
    strokeWidth={3}
  />
</AreaChart>
                          </ResponsiveContainer>
                        ) : (
                          <p>No monthly order data available.</p>
                        )}
                      </article>

                      <article
                        className="admin-panel"
                        style={chartCardStyle}
                      >
                        <h3 style={chartTitleStyle}>
                          Monthly Order Value
                        </h3>

                        {monthly.length > 0 ? (
                          <ResponsiveContainer
                            width="100%"
                            height={260}
                          >
                            <LineChart data={monthly}>
                              <CartesianGrid
                                strokeDasharray="3 3"
                              />

                              <XAxis dataKey="month" />

                              <YAxis />

                              <Tooltip
                                formatter={(value) =>
                                  `₹${Number(value).toLocaleString(
                                    "en-IN"
                                  )}`
                                }
                              />

                              <Line
                                type="monotone"
                                dataKey="order_value"
                                name="Order Value"
                                stroke="#16a085"
                                strokeWidth={3}
                                activeDot={{ r: 7 }}
                              />
                            </LineChart>
                          </ResponsiveContainer>
                        ) : (
                          <p>
                            No monthly order value available.
                          </p>
                        )}
                      </article>
                    </div>

                    {/* Monthly Customer Registrations */}
                    <article
                      className="admin-panel"
                      style={chartCardStyle}
                    >
                      <h3 style={chartTitleStyle}>
                        Monthly Customer Registrations
                      </h3>

                      {monthly.length > 0 ? (
                        <ResponsiveContainer
                          width="100%"
                          height={260}
                        >
                          <BarChart data={monthly}>
                            <CartesianGrid
                              strokeDasharray="3 3"
                            />

                            <XAxis dataKey="month" />

                            <YAxis
                              allowDecimals={false}
                            />

                            <Tooltip />

                            <Bar
                              dataKey="customers"
                              name="New Customers"
                              fill="#3498db"
                              radius={[5, 5, 0, 0]}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      ) : (
                        <p>
                          No customer registration data available.
                        </p>
                      )}
                    </article>

                    {/* Order Status and Top Products */}
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns:
                          "repeat(auto-fit, minmax(280px, 1fr))",
                        gap: "18px",
                      }}
                    >
                      {/* Order Status Pie Chart */}
                      <article
                        className="admin-panel"
                        style={chartCardStyle}
                      >
                        <h3 style={chartTitleStyle}>
                          Order Status Distribution
                        </h3>

                        {orderStatus.length > 0 ? (
                          <ResponsiveContainer
                            width="100%"
                            height={280}
                          >
                            <PieChart>
                              <Pie
                                data={orderStatus}
                                dataKey="count"
                                nameKey="status"
                                cx="50%"
                                cy="50%"
                                outerRadius={90}
                                label
                              >
                                {orderStatus.map(
                                  (entry, index) => (
                                    <Cell
                                      key={
                                        entry.status || index
                                      }
                                      fill={
                                        CHART_COLORS[
                                          index %
                                            CHART_COLORS.length
                                        ]
                                      }
                                    />
                                  )
                                )}
                              </Pie>

                              <Tooltip />
                              <Legend />
                            </PieChart>
                          </ResponsiveContainer>
                        ) : (
                          <p>
                            No order status data available.
                          </p>
                        )}
                      </article>

                      {/* Top 5 Products */}
                      <article
                        className="admin-panel"
                        style={chartCardStyle}
                      >
                        <h3 style={chartTitleStyle}>
                          Top 5 Ordered Products
                        </h3>

                        {topProducts.length > 0 ? (
                          <ResponsiveContainer
                            width="100%"
                            height={280}
                          >
                            <BarChart
                              data={topProducts}
                              layout="vertical"
                              margin={{
                                left: 15,
                                right: 20,
                              }}
                            >
                              <CartesianGrid
                                strokeDasharray="3 3"
                              />

                              <XAxis
                                type="number"
                                allowDecimals={false}
                              />

                              <YAxis
                                type="category"
                                dataKey="name"
                                width={120}
                                tick={{ fontSize: 11 }}
                              />

                              <Tooltip />

                              <Bar
                                dataKey="units_sold"
                                name="Units Sold"
                                fill="#f39c12"
                                radius={[0, 5, 5, 0]}
                              />
                            </BarChart>
                          </ResponsiveContainer>
                        ) : (
                          <p>
                            No ordered products available.
                          </p>
                        )}
                      </article>
                    </div>

                    {/* Low Stock Products */}
                    <article
                      className="admin-panel"
                      style={chartCardStyle}
                    >
                      <h3 style={chartTitleStyle}>
                        Low Stock Products
                      </h3>

                      {lowStock.length > 0 ? (
                        <ResponsiveContainer
                          width="100%"
                          height={Math.max(
                            220,
                            lowStock.length * 55
                          )}
                        >
                          <BarChart
                            data={lowStock}
                            layout="vertical"
                            margin={{
                              left: 15,
                              right: 25,
                            }}
                          >
                            <CartesianGrid
                              strokeDasharray="3 3"
                            />

                            <XAxis
                              type="number"
                              allowDecimals={false}
                            />

                            <YAxis
                              type="category"
                              dataKey="name"
                              width={150}
                              tick={{ fontSize: 11 }}
                            />

                            <Tooltip />

                            <Bar
                              dataKey="stock_quantity"
                              name="Available Stock"
                              fill="#e74c3c"
                              radius={[0, 5, 5, 0]}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      ) : (
                        <p>No low-stock products found.</p>
                      )}
                    </article>
                                        {/* Inventory Health and Category-wise Inventory */}
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns:
                          "repeat(auto-fit, minmax(280px, 1fr))",
                        gap: "18px",
                      }}
                    >
                      {/* Inventory Health Donut Chart */}
                      <article
                        className="admin-panel"
                        style={chartCardStyle}
                      >
                        <h3 style={chartTitleStyle}>
                          Inventory Health
                        </h3>

                        {inventoryHealth.length > 0 ? (
                          <ResponsiveContainer
                            width="100%"
                            height={280}
                          >
                            <PieChart>
                              <Pie
                                data={inventoryHealth}
                                dataKey="count"
                                nameKey="name"
                                cx="50%"
                                cy="50%"
                                innerRadius={55}
                                outerRadius={95}
                                paddingAngle={4}
                                label
                              >
                                {inventoryHealth.map(
                                  (entry, index) => (
                                    <Cell
                                      key={entry.name}
                                      fill={
                                        ["#16a085", "#f39c12", "#e74c3c"][
                                          index % 3
                                        ]
                                      }
                                    />
                                  )
                                )}
                              </Pie>
                              <Tooltip />
                              <Legend />
                            </PieChart>
                          </ResponsiveContainer>
                        ) : (
                          <p>No inventory health data available.</p>
                        )}
                      </article>

                      {/* Category-wise Inventory Bar Chart */}
                      <article
                        className="admin-panel"
                        style={chartCardStyle}
                      >
                        <h3 style={chartTitleStyle}>
                          Category-wise Inventory
                        </h3>

                        {categoryStock.length > 0 ? (
                          <ResponsiveContainer
                            width="100%"
                            height={Math.max(
                              280,
                              categoryStock.length * 55
                            )}
                          >
                            <BarChart
                              data={categoryStock}
                              layout="vertical"
                              margin={{
                                left: 15,
                                right: 25,
                              }}
                            >
                              <CartesianGrid
                                strokeDasharray="3 3"
                              />
                              <XAxis
                                type="number"
                                allowDecimals={false}
                              />
                              <YAxis
                                type="category"
                                dataKey="category"
                                width={110}
                                tick={{ fontSize: 11 }}
                              />
                              <Tooltip />
                              <Bar
                                dataKey="total_stock"
                                name="Total Stock"
                                fill="#3498db"
                                radius={[0, 5, 5, 0]}
                              />
                            </BarChart>
                          </ResponsiveContainer>
                        ) : (
                          <p>No category inventory data available.</p>
                        )}
                      </article>
                    </div>

                    <p
                      style={{
                        fontSize: "12px",
                        opacity: 0.75,
                        margin: 0,
                      }}
                    >
                      Order Value includes non-cancelled orders;
                      it is not confirmed payment revenue.
                    </p>
                  </>
                )}
              </section>
            )}

            {/* =====================================
                EXISTING ADMIN SECTIONS
            ===================================== */}

            <section className="admin-panel">
              {section !== "Orders" && (
                <div className="admin-panel-heading">
                  <h2>
                    {section === "Dashboard"
                      ? "Product Overview"
                      : section}
                  </h2>

                  {section === "Products" && (
                    <div
                      style={{
                        display: "flex",
                        gap: "10px",
                        flexWrap: "wrap",
                      }}
                    >
                      <button
                        className="admin-add-button"
                        onClick={openAddForm}
                        disabled={bulkUploading}
                      >
                        + Add Product
                      </button>

                      <label
                        className="admin-add-button"
                        style={{
                          cursor: bulkUploading
                            ? "not-allowed"
                            : "pointer",
                          opacity: bulkUploading ? 0.6 : 1,
                        }}
                      >
                        {bulkUploading
                          ? "Uploading..."
                          : "Bulk Upload CSV"}

                        <input
                          type="file"
                          accept=".csv,text/csv"
                          onChange={handleBulkUpload}
                          disabled={bulkUploading}
                          style={{ display: "none" }}
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}

              {bulkProgress && (
                <p role="status" aria-live="polite">
                  {bulkProgress}
                </p>
              )}

              {section === "Products" && (
                <p>
                  CSV upload supports up to 50 products at a time.
                  Each row must include a product name, category,
                  price, stock quantity, and an optional direct
                  image URL.
                </p>
              )}

              {/* Add/Edit Product Form */}
              {showForm && section === "Products" && (
                <form
                  className="product-admin-form"
                  onSubmit={saveProduct}
                >
                  <h3>
                    {editingId
                      ? "Edit Product"
                      : "Add New Product"}
                  </h3>

                  <div className="product-form-grid">
                    <label>
                      Product Name *
                      <input
                        name="name"
                        value={form.name}
                        onChange={updateField}
                        required
                        maxLength={200}
                      />
                    </label>

                    <label>
                      Category *
                      <select
                        name="category"
                        value={form.category}
                        onChange={updateField}
                        required
                      >
                        <option value="" disabled>
                          Choose a category
                        </option>

                        {PRODUCT_CATEGORIES.map(
                          (category) => (
                            <option
                              key={category.id}
                              value={category.name}
                            >
                              {category.name}
                            </option>
                          )
                        )}
                      </select>
                    </label>

                    <label>
                      Price (₹) *
                      <input
                        name="price"
                        type="number"
                        min="0"
                        step="0.01"
                        value={form.price}
                        onChange={updateField}
                        required
                      />
                    </label>

                    <label>
                      Stock Quantity *
                      <input
                        name="stock_quantity"
                        type="number"
                        min="0"
                        step="1"
                        value={form.stock_quantity}
                        onChange={updateField}
                        required
                      />
                    </label>

                    <label className="product-form-full">
                      Image URL
                      <input
                        name="image_url"
                        type="url"
                        value={form.image_url}
                        onChange={updateField}
                        placeholder="https://example.com/product.jpg"
                      />
                    </label>

                    {form.image_url && (
                      <div className="product-form-full">
                        <p>Image preview:</p>

                        <img
                          src={form.image_url}
                          alt="Product preview"
                          style={{
                            width: "140px",
                            height: "140px",
                            objectFit: "contain",
                            border: "1px solid #ddd",
                            borderRadius: "8px",
                          }}
                          onError={(event) => {
                            event.currentTarget.style.display =
                              "none";
                          }}
                          onLoad={(event) => {
                            event.currentTarget.style.display =
                              "block";
                          }}
                        />
                      </div>
                    )}

                    <label className="product-form-full">
                      Description
                      <textarea
                        name="description"
                        value={form.description}
                        onChange={updateField}
                        rows="3"
                      />
                    </label>
                  </div>

                  <div className="product-form-actions">
                    <button
                      type="submit"
                      disabled={saving || bulkUploading}
                    >
                      {saving
                        ? "Saving..."
                        : editingId
                          ? "Save Changes"
                          : "Add Product"}
                    </button>

                    <button
                      type="button"
                      className="cancel-button"
                      onClick={() => {
                        setShowForm(false);
                        setError("");
                      }}
                      disabled={saving || bulkUploading}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {/* Products, Archived Products and Dashboard Overview */}
              {["Dashboard", "Products", "Archived Products"].includes(section) ? (
                displayedProducts.length === 0 ? (
                  <p>
                    {section === "Archived Products"
                      ? "No archived products found."
                      : "No active products found in the database."}
                  </p>
                ) : (
                  <div className="admin-table-wrapper">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Image</th>
                          <th>Product</th>
                          <th>Category</th>
                          <th>Price</th>
                          <th>Stock</th>
                          {section !== "Dashboard" && <th>Actions</th>}
                        </tr>
                      </thead>

                      <tbody>
                        {displayedProducts.map((product) => (
                          <tr key={product.id}>
                            <td>
                              {product.image_url ? (
                                <img
                                  src={product.image_url}
                                  alt={product.name}
                                  loading="lazy"
                                  style={{
                                    width: "55px",
                                    height: "55px",
                                    objectFit: "contain",
                                    borderRadius: "6px",
                                  }}
                                  onError={(event) => {
                                    event.currentTarget.style.display = "none";
                                  }}
                                />
                              ) : (
                                "No image"
                              )}
                            </td>

                            <td>{product.name}</td>

                            <td>{getCategoryName(product.category)}</td>

                            <td>
                              ₹{Number(product.price || 0).toLocaleString("en-IN")}
                            </td>

                            <td>{product.stock_quantity ?? "—"}</td>

                            {section === "Products" && (
                              <td>
                                <div className="product-row-actions">
                                  <button
                                    type="button"
                                    onClick={() => openEditForm(product)}
                                  >
                                    Edit
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => archiveProduct(product)}
                                    disabled={bulkUploading}
                                  >
                                    Archive
                                  </button>

                                  <button
                                    type="button"
                                    className="delete-button"
                                    onClick={() => deleteProduct(product)}
                                    disabled={bulkUploading}
                                  >
                                    Delete
                                  </button>
                                </div>
                              </td>
                            )}

                            {section === "Archived Products" && (
                              <td>
                                <div className="product-row-actions">
                                  <button
                                    type="button"
                                    onClick={() => restoreProduct(product)}
                                    disabled={bulkUploading}
                                  >
                                    Restore
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : section === "Customers" ? (
                customers.length === 0 ? (
                  <p>
                    No customer accounts are available to display.
                  </p>
                ) : (
                  <div className="admin-table-wrapper">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>Email</th>
                          <th>Role</th>
                        </tr>
                      </thead>

                      <tbody>
                        {customers.map((customer) => (
                          <tr key={customer.id}>
                            <td>{customer.full_name}</td>
                            <td>{customer.email}</td>
                            <td>{customer.role}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
                           ) : section === "Orders" ? (
                              <AdminOrders />
              ) : section === "Feedback" ? (
                <AdminFeedback />
              ) : section === "Categories" ? (                <div className="admin-category-grid">
                  {categorySummaries.map((category) => (
                    <article
                      className="admin-category-card"
                      key={category.id}
                    >
                      <span
                        className="admin-category-icon"
                        aria-hidden="true"
                      >
                        {category.icon}
                      </span>

                      <div>
                        <h3>{category.name}</h3>

                        <p>
                          <strong>
                            {category.productCount}
                          </strong>{" "}
                          {category.productCount === 1
                            ? "product"
                            : "products"}
                        </p>
                      </div>
                    </article>
                  ))}
                </div>
              ) : section === "Settings" ? (
                <div className="admin-settings">
                  <div>
                    <h3>Appearance</h3>

                    <p>
                      Choose the theme used across the TechLite
                      dashboard and store.
                    </p>
                  </div>

                  <div className="admin-setting-row">
                    <div>
                      <strong>Dark mode</strong>

                      <span>
                        Reduce brightness with a darker interface.
                      </span>
                    </div>

                    <button
                      type="button"
                      className={`admin-theme-switch ${
                        theme === "dark" ? "enabled" : ""
                      }`}
                      role="switch"
                      aria-checked={theme === "dark"}
                      aria-label="Dark mode"
                      onClick={() =>
                        setTheme((current) =>
                          current === "light"
                            ? "dark"
                            : "light"
                        )
                      }
                    >
                      <span />
                    </button>
                  </div>
                </div>
              ) : section === "Notifications" ? (
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                    <h2>Admin Activity Notifications</h2>
                    <span
                      style={{
                        background: "#7000c8",
                        color: "#fff",
                        padding: "5px 12px",
                        borderRadius: "20px",
                        fontSize: "13px",
                        fontWeight: "600",
                      }}
                    >
                      {unreadCount} Unread
                    </span>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "12px",
                      flexWrap: "wrap",
                      marginTop: "12px",
                      marginBottom: "16px",
                    }}
                  >
                    <p style={{ margin: 0 }}>
                      Monitor new orders, payments, customers, messages,
                      cancellations and low stock.
                    </p>

                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="admin-add-button"
                        onClick={loadActivityNotifications}
                        disabled={activityLoading}
                      >
                        {activityLoading ? "Loading..." : "Refresh Activity"}
                      </button>

                      <button
                        type="button"
                        className="admin-add-button"
                        onClick={markAllActivityNotificationsRead}
                        disabled={unreadCount === 0 || activityLoading}
                      >
                        Mark All as Read
                      </button>
                    </div>
                  </div>

                  {activityError && (
                    <p style={{ color: "#dc2626" }}>{activityError}</p>
                  )}

                  {activityLoading ? (
                    <p>Loading activity notifications...</p>
                  ) : activityNotifications.length === 0 ? (
                    <p>No activity notifications yet.</p>
                  ) : (
                    <div
                      style={{
                        display: "grid",
                        gap: "12px",
                        marginBottom: "30px",
                      }}
                    >
                      {activityNotifications.map((item) => {
                        const icons = {
                          ORDER: "🛒",
                          PAYMENT: "💳",
                          CANCELLATION: "❌",
                          CUSTOMER: "👤",
                          MESSAGE: "📩",
                          LOW_STOCK: "📦",
                        };

                        return (
                          <div
                            key={item.id}
                            style={{
                              padding: "16px",
                              borderRadius: "12px",
                              border: item.is_read
                                ? "1px solid #ddd"
                                : "1px solid #7000c8",
                              background: item.is_read
                                ? "var(--admin-card-bg, #fff)"
                                : "rgba(112, 0, 200, 0.07)",
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: "16px",
                              flexWrap: "wrap",
                            }}
                          >
                            <div style={{ flex: 1, minWidth: "220px" }}>
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "9px",
                                  marginBottom: "7px",
                                }}
                              >
                                <span style={{ fontSize: "22px" }}>
                                  {icons[item.notification_type] || "🔔"}
                                </span>

                                <strong>{item.title}</strong>

                                {!item.is_read && (
                                  <span
                                    style={{
                                      background: "#7000c8",
                                      color: "#fff",
                                      borderRadius: "10px",
                                      padding: "3px 8px",
                                      fontSize: "11px",
                                    }}
                                  >
                                    NEW
                                  </span>
                                )}
                              </div>

                              <p style={{ margin: "4px 0 8px" }}>
                                {item.message}
                              </p>

                              <small style={{ opacity: 0.7 }}>
                                {item.created_at
                                  ? new Date(item.created_at).toLocaleString()
                                  : "Date unavailable"}
                              </small>

                              {item.related_id && (
                                <small
                                  style={{
                                    display: "block",
                                    marginTop: "5px",
                                    opacity: 0.7,
                                  }}
                                >
                                  {item.related_type}: {item.related_id}
                                </small>
                              )}
                            </div>

                            {!item.is_read && (
                              <button
                                type="button"
                                className="admin-add-button"
                                disabled={updatingNotificationId === item.id}
                                onClick={() =>
                                  markActivityNotificationRead(item.id)
                                }
                              >
                                {updatingNotificationId === item.id
                                  ? "Updating..."
                                  : "Mark as Read"}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <hr
                    style={{
                      margin: "25px 0",
                      border: 0,
                      borderTop: "1px solid var(--admin-border, #ddd)",
                    }}
                  />

                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                    <h2>Failed Order Notifications</h2>
                    <button
                      type="button"
                      className="admin-add-button"
                      onClick={loadFailedNotifications}
                      disabled={notificationsLoading}
                    >
                      {notificationsLoading ? "Loading..." : "Refresh"}
                    </button>
                  </div>

                  <p>View failed order notifications and retry sending them.</p>

                  {notificationsLoading ? (
                    <p>Loading failed notifications...</p>
                  ) : failedNotifications.length === 0 ? (
                    <p>No failed order notifications found.</p>
                  ) : (
                    <div className="admin-table-wrapper">
                      <table className="admin-table">
                        <thead>
                          <tr>
                            <th>Order ID</th>
                            <th>Customer ID</th>
                            <th>Amount</th>
                            <th>Attempts</th>
                            <th>Last Error</th>
                            <th>Created</th>
                            <th>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {failedNotifications.map((item) => (
                            <tr key={item.order_id}>
                              <td>{item.order_id}</td>
                              <td>{item.customer_id ?? "—"}</td>
                              <td>
                                {item.total_amount != null
                                  ? `₹${Number(item.total_amount).toFixed(2)}`
                                  : "—"}
                              </td>
                              <td>{item.notification_attempts ?? 0}</td>
                              <td>{item.notification_last_error || "—"}</td>
                              <td>
                                {item.created_at
                                  ? new Date(item.created_at).toLocaleString()
                                  : "—"}
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="admin-add-button"
                                  disabled={retryingOrderId === item.order_id}
                                  onClick={() => retryNotification(item.order_id)}
                                >
                                  {retryingOrderId === item.order_id
                                    ? "Retrying..."
                                    : "Retry"}
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ) : section === "Messages" ? (
                <AdminMessages />
              ) : section === "Reports & Export" ? (
                <div className="admin-reports-section">
                  <h2>Reports & Export</h2>
                  <p>Download your store reports in Excel or PDF format.</p>

                  <div className="admin-reports-grid">
                    {[
                      ["Products", "products"],
                      ["Customers", "customers"],
                      ["Orders", "orders"],
                      ["Sales", "sales"],
                    ].map(([title, type]) => (
                      <div className="admin-report-card" key={type}>
                        <h3>{title} Report</h3>
                        <p>Export {title.toLowerCase()} data.</p>
                        <div className="admin-report-buttons">
                          <button type="button" onClick={() => downloadReport(type, "excel")}>
                            Download Excel
                          </button>
                          <button type="button" onClick={() => downloadReport(type, "pdf")}>
                            Download PDF
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {reportChartsLoading && <p>Generating Matplotlib charts...</p>}
                  {reportChartsError && <p className="admin-error">{reportChartsError}</p>}

                  <div className="admin-report-chart-grid">
                    {[
                      ["Products", "products"],
                      ["Customers", "customers"],
                      ["Orders", "orders"],
                      ["Sales", "sales"],
                    ].map(([title, type]) => (
                      <div className="admin-report-chart-card" key={type}>
                        <h3>{title} Data Visualization</h3>
                        {reportCharts[type] ? (
                          <img
                            src={reportCharts[type]}
                            alt={`${title} report chart`}
                            style={{
                              width: "100%",
                              maxWidth: "650px",
                              height: "auto",
                              borderRadius: "8px",
                            }}
                          />
                        ) : (
                          !reportChartsLoading && <p>Chart not available.</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
    </section>
    </>
    )}
      </main>
    </div>
  );
}
