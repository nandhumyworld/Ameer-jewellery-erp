import { useState, useEffect } from 'react';
import { Printer, Bluetooth, Wifi, Usb, Tag, FileText, Receipt, Save, CheckCircle2, AlertCircle } from 'lucide-react';
import { api } from '../lib/api';
import { getShopName } from '../lib/shop';
import { dispatchThermalPrint } from '../lib/printer';
import TagPrintModal from '../components/TagPrintModal';

export default function PrinterSettingsPage({ printerSettings, canDesign = false, onSaved }) {
  const [form, setForm] = useState(printerSettings || {});
  const [statusMsg, setStatusMsg] = useState({}); // { barcode: {type,text}, thermal: {type,text}, a4: {type,text} }
  const [busyRole, setBusyRole] = useState('');
  const [tagTestItem, setTagTestItem] = useState(null);
  const [browserTestMode, setBrowserTestMode] = useState(null); // 'THERMAL_USB' | 'A4' | null

  useEffect(() => {
    if (printerSettings) setForm(printerSettings);
  }, [printerSettings]);

  const setRoleStatus = (role, type, text) => {
    setStatusMsg(prev => ({ ...prev, [role]: { type, text } }));
  };

  const saveRole = async (role) => {
    setBusyRole(role);
    setRoleStatus(role, '', '');
    try {
      const updated = await api.put(`/api/printers/${role}`, form);
      onSaved?.(updated);
      setRoleStatus(role, 'ok', 'Printer settings saved.');
    } catch (err) {
      setRoleStatus(role, 'err', err.message);
    } finally {
      setBusyRole('');
    }
  };

  const handleTestPrintBarcode = () => {
    setTagTestItem({
      item_code: 'TEST-001',
      item_name: 'Barcode Label Test Tag',
      metal_type: 'Gold',
      purity: '916',
      gross_wt: 5.0,
      stone_wt: 0,
      net_wt: 5.0,
      va_percent: 12,
      huid: 'A9K2M1',
      tray_location: 'TRAY-A1'
    });
  };

  const handleTestPrintThermal = async () => {
    setRoleStatus('thermal', '', '');
    const mode = form.thermal_mode || 'USB';
    if (mode === 'USB') {
      setBrowserTestMode('THERMAL_USB');
      setTimeout(() => window.print(), 150);
      return;
    }

    setBusyRole('thermal_test');
    try {
      const res = await dispatchThermalPrint('TEST', {}, form);
      if (mode === 'BLUETOOTH') {
        const nextForm = { ...form, thermal_bt_device: res.deviceName };
        setForm(nextForm);
        const saved = await api.put('/api/printers/thermal', nextForm);
        onSaved?.(saved);
        setRoleStatus('thermal', 'ok', `Bluetooth Test Print sent to "${res.deviceName}".`);
      } else {
        setRoleStatus('thermal', 'ok', res.message || `TCP Test Print sent to ${form.thermal_lan_ip}:${form.thermal_lan_port}.`);
      }
    } catch (err) {
      setRoleStatus('thermal', 'err', err.message);
    } finally {
      setBusyRole('');
    }
  };

  const handleTestPrintA4 = () => {
    setBrowserTestMode('A4');
    setTimeout(() => window.print(), 150);
  };

  return (
    <div className="space-y-5">
      <div className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs no-print">
        <h2 className="font-bold text-base text-stone-900 flex items-center gap-2">
          <Printer className="w-5 h-5 text-amber-700" />
          3-Printer Settings & Connection Manager
        </h2>
        <p className="text-xs text-stone-500 mt-0.5">
          Configure and route printing separately for Barcode Labels, 80mm Thermal Slips, and A4 Invoices & Reports.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 no-print">
        {/* PRINTER 1: BARCODE LABEL PRINTER (TSC TE244) */}
        <div className="bg-white rounded-xl border border-stone-200 shadow-xs flex flex-col overflow-hidden">
          <div className="px-4 py-3 bg-amber-950 text-amber-50 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Tag className="w-4 h-4 text-amber-300" />
              <span className="font-bold text-sm">1. Barcode Label Printer</span>
            </div>
            <span className="text-[10px] bg-amber-800 px-2 py-0.5 rounded font-semibold">Tags Only</span>
          </div>

          <div className="p-4 space-y-3.5 text-xs flex-1">
            <p className="text-stone-500">
              Used exclusively for jewellery barcode tags, linked directly to your <strong>Tag Designer</strong> dimensions and offsets.
            </p>

            <div>
              <label className="block font-semibold text-stone-700 mb-1">Printer Name / Driver</label>
              <input
                type="text"
                value={form.barcode_printer_name || ''}
                onChange={e => setForm(f => ({ ...f, barcode_printer_name: e.target.value }))}
                placeholder="TSC TE244"
                className="w-full px-3 py-2 border border-stone-300 rounded-lg font-semibold"
              />
            </div>

            <div>
              <label className="block font-semibold text-stone-700 mb-1">Connection Type</label>
              <select
                value={form.barcode_connection || 'USB_DRIVER'}
                onChange={e => setForm(f => ({ ...f, barcode_connection: e.target.value }))}
                className="w-full px-3 py-2 border border-stone-300 rounded-lg bg-white"
              >
                <option value="USB_DRIVER">USB / System Printer Driver</option>
                <option value="LAN_RAW">Network / LAN Printer</option>
              </select>
            </div>

            {form.barcode_connection === 'LAN_RAW' && (
              <div className="grid grid-cols-3 gap-2 bg-stone-50 p-2.5 rounded-lg border border-stone-200">
                <div className="col-span-2">
                  <label className="block text-[10px] font-semibold text-stone-500 mb-1">IP Address</label>
                  <input
                    type="text"
                    value={form.barcode_lan_ip || ''}
                    onChange={e => setForm(f => ({ ...f, barcode_lan_ip: e.target.value }))}
                    className="w-full px-2 py-1.5 border border-stone-300 rounded bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-stone-500 mb-1">Port</label>
                  <input
                    type="number"
                    value={form.barcode_lan_port || 9100}
                    onChange={e => setForm(f => ({ ...f, barcode_lan_port: Number(e.target.value) }))}
                    className="w-full px-2 py-1.5 border border-stone-300 rounded bg-white font-mono"
                  />
                </div>
              </div>
            )}

            <div className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 text-[11px] text-amber-900">
              Tag size comes from the tag template chosen when printing (default <strong>80 × 11 mm</strong>, the 30 mm tail included).
              Set the printer driver's paper size to the same, and in the print window use Margins: None, Scale: 100%, no headers.
            </div>

            {statusMsg.barcode?.text && (
              <div className={`p-2 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 ${
                statusMsg.barcode.type === 'ok' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-red-50 text-red-700 border border-red-200'
              }`}>
                {statusMsg.barcode.type === 'ok' ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                <span>{statusMsg.barcode.text}</span>
              </div>
            )}
          </div>

          <div className="p-4 pt-0 flex gap-2">
            <button
              onClick={() => saveRole('barcode')}
              disabled={busyRole === 'barcode'}
              className="flex-1 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" /> Save Printer Settings
            </button>
            <button
              onClick={handleTestPrintBarcode}
              className="px-3.5 py-2 bg-stone-900 hover:bg-stone-800 text-white font-bold text-xs rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> Test Print
            </button>
          </div>
        </div>

        {/* PRINTER 2: 3-INCH (80mm) THERMAL RECEIPT PRINTER */}
        <div className="bg-white rounded-xl border border-stone-200 shadow-xs flex flex-col overflow-hidden">
          <div className="px-4 py-3 bg-stone-900 text-white flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Receipt className="w-4 h-4 text-amber-400" />
              <span className="font-bold text-sm">2. 3-Inch (80mm) Thermal</span>
            </div>
            <span className="text-[10px] bg-stone-700 px-2 py-0.5 rounded font-semibold">Estimates & Advances</span>
          </div>

          <div className="p-4 space-y-3.5 text-xs flex-1">
            <p className="text-stone-500">
              Used for <strong>Estimate Bills</strong> and <strong>Order Advance Receipts</strong>.
            </p>

            <div>
              <label className="block font-semibold text-stone-700 mb-1">Thermal Printer Name</label>
              <input
                type="text"
                value={form.thermal_printer_name || ''}
                onChange={e => setForm(f => ({ ...f, thermal_printer_name: e.target.value }))}
                placeholder="80mm Thermal Receipt Printer"
                className="w-full px-3 py-2 border border-stone-300 rounded-lg font-semibold"
              />
            </div>

            <div>
              <label className="block font-semibold text-stone-700 mb-1.5">Connection Mode</label>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: 'BLUETOOTH', label: 'Bluetooth', Icon: Bluetooth },
                  { id: 'LAN', label: 'Wi-Fi / LAN', Icon: Wifi },
                  { id: 'USB', label: 'USB Driver', Icon: Usb }
                ].map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setForm(f => ({ ...f, thermal_mode: id }))}
                    className={`py-2 px-2 rounded-lg border font-bold flex flex-col items-center gap-1 cursor-pointer ${
                      form.thermal_mode === id
                        ? 'bg-amber-50 border-amber-600 text-amber-950'
                        : 'bg-stone-50 border-stone-200 text-stone-600 hover:bg-stone-100'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span className="text-[11px]">{label}</span>
                  </button>
                ))}
              </div>
            </div>

            {form.thermal_mode === 'LAN' && (
              <div className="grid grid-cols-3 gap-2 bg-sky-50 p-3 rounded-lg border border-sky-200">
                <div className="col-span-2">
                  <label className="block text-[10px] font-bold text-sky-900 mb-1">Printer IP Address</label>
                  <input
                    type="text"
                    placeholder="192.168.1.100"
                    value={form.thermal_lan_ip || ''}
                    onChange={e => setForm(f => ({ ...f, thermal_lan_ip: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-sky-300 rounded bg-white font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-sky-900 mb-1">Port</label>
                  <input
                    type="number"
                    value={form.thermal_lan_port ?? 9100}
                    onChange={e => setForm(f => ({ ...f, thermal_lan_port: Number(e.target.value) }))}
                    className="w-full px-2.5 py-1.5 border border-sky-300 rounded bg-white font-mono font-bold"
                  />
                </div>
                <div className="col-span-3 text-[10px] text-sky-800">
                  Sends ESC/POS raw commands directly over TCP socket from backend server.
                </div>
              </div>
            )}

            {form.thermal_mode === 'BLUETOOTH' && (
              <div className="bg-indigo-50 p-3 rounded-lg border border-indigo-200 text-[11px] text-indigo-900 space-y-1">
                <div className="font-bold">Direct Web Bluetooth ESC/POS Printing</div>
                <div>
                  {form.thermal_bt_device
                    ? `Last paired: ${form.thermal_bt_device}`
                    : 'Click Test Print to pair & send test receipt via Chrome/Edge Bluetooth.'}
                </div>
              </div>
            )}

            {form.thermal_mode === 'USB' && (
              <div className="bg-stone-50 p-3 rounded-lg border border-stone-200 text-[11px] text-stone-600">
                Uses standard browser print dialog formatted for 80mm continuous thermal roll.
              </div>
            )}

            {statusMsg.thermal?.text && (
              <div className={`p-2 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 ${
                statusMsg.thermal.type === 'ok' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-red-50 text-red-700 border border-red-200'
              }`}>
                {statusMsg.thermal.type === 'ok' ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                <span>{statusMsg.thermal.text}</span>
              </div>
            )}
          </div>

          <div className="p-4 pt-0 flex gap-2">
            <button
              onClick={() => saveRole('thermal')}
              disabled={busyRole === 'thermal'}
              className="flex-1 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" /> Save Printer Settings
            </button>
            <button
              onClick={handleTestPrintThermal}
              disabled={busyRole === 'thermal_test'}
              className="px-3.5 py-2 bg-stone-900 hover:bg-stone-800 text-white font-bold text-xs rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> {busyRole === 'thermal_test' ? 'Sending...' : 'Test Print'}
            </button>
          </div>
        </div>

        {/* PRINTER 3: A4 PRINTER (LASER / INKJET) */}
        <div className="bg-white rounded-xl border border-stone-200 shadow-xs flex flex-col overflow-hidden">
          <div className="px-4 py-3 bg-slate-800 text-white flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-sky-300" />
              <span className="font-bold text-sm">3. A4 Printer (Laser/Inkjet)</span>
            </div>
            <span className="text-[10px] bg-slate-700 px-2 py-0.5 rounded font-semibold">Invoices & Reports</span>
          </div>

          <div className="p-4 space-y-3.5 text-xs flex-1">
            <p className="text-stone-500">
              Used exclusively for <strong>Missing Audit Slips</strong> and <strong>Reports</strong>.
            </p>

            <div>
              <label className="block font-semibold text-stone-700 mb-1">A4 Printer Name</label>
              <input
                type="text"
                value={form.a4_printer_name || ''}
                onChange={e => setForm(f => ({ ...f, a4_printer_name: e.target.value }))}
                placeholder="HP LaserJet / Epson Inkjet"
                className="w-full px-3 py-2 border border-stone-300 rounded-lg font-semibold"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block font-semibold text-stone-700 mb-1">Paper Size</label>
                <select
                  value={form.a4_paper_size || 'A4'}
                  onChange={e => setForm(f => ({ ...f, a4_paper_size: e.target.value }))}
                  className="w-full px-2.5 py-2 border border-stone-300 rounded-lg bg-white"
                >
                  <option value="A4">A4</option>
                  <option value="A5">A5</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-stone-700 mb-1">Orientation</label>
                <select
                  value={form.a4_orientation || 'portrait'}
                  onChange={e => setForm(f => ({ ...f, a4_orientation: e.target.value }))}
                  className="w-full px-2.5 py-2 border border-stone-300 rounded-lg bg-white"
                >
                  <option value="portrait">Portrait</option>
                  <option value="landscape">Landscape</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-stone-700 mb-1">Copies</label>
                <input
                  type="number"
                  min="1"
                  max="5"
                  value={form.a4_copies || 1}
                  onChange={e => setForm(f => ({ ...f, a4_copies: Number(e.target.value) }))}
                  className="w-full px-2.5 py-2 border border-stone-300 rounded-lg"
                />
              </div>
            </div>

            {statusMsg.a4?.text && (
              <div className={`p-2 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 ${
                statusMsg.a4.type === 'ok' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-red-50 text-red-700 border border-red-200'
              }`}>
                {statusMsg.a4.type === 'ok' ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                <span>{statusMsg.a4.text}</span>
              </div>
            )}
          </div>

          <div className="p-4 pt-0 flex gap-2">
            <button
              onClick={() => saveRole('a4')}
              disabled={busyRole === 'a4'}
              className="flex-1 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" /> Save Printer Settings
            </button>
            <button
              onClick={handleTestPrintA4}
              className="px-3.5 py-2 bg-stone-900 hover:bg-stone-800 text-white font-bold text-xs rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> Test Print
            </button>
          </div>
        </div>
      </div>

      {/* Barcode Test Print Modal */}
      <TagPrintModal
        item={tagTestItem}
        printerSettings={form}
        canDesign={canDesign}
        onClose={() => setTagTestItem(null)}
      />

      {/* Hidden Browser Print Target for USB 80mm Test & A4 Test */}
      {browserTestMode && (
        <div className="hidden print:block print-only-container">
          <style>{`
            @media print {
              @page {
                size: ${browserTestMode === 'THERMAL_USB' ? '80mm auto' : `${form.a4_paper_size || 'A4'} ${form.a4_orientation || 'portrait'}`};
                margin: ${browserTestMode === 'THERMAL_USB' ? '3mm' : '12mm'};
              }
            }
          `}</style>
          {browserTestMode === 'THERMAL_USB' ? (
            <div className="w-[76mm] p-3 font-mono text-xs text-black">
              <div className="text-center font-bold text-sm border-b border-dashed border-black pb-2 mb-2">
                {getShopName()}
              </div>
              <div className="text-center font-bold mb-2">80mm USB THERMAL TEST PRINT</div>
              <div>Printer: {form.thermal_printer_name}</div>
              <div>Width: 80mm Continuous</div>
              <div>Status: OK</div>
            </div>
          ) : (
            <div className="p-6 text-black border border-stone-300">
              <h1 className="text-xl font-bold mb-2">{getShopName()} — A4 Printer Test Page</h1>
              <p className="text-sm mb-1">Printer: <strong>{form.a4_printer_name}</strong></p>
              <p className="text-sm mb-1">Paper Size: <strong>{form.a4_paper_size || 'A4'}</strong> ({form.a4_orientation || 'portrait'})</p>
              <p className="text-sm">Used for Missing Audit Slips and Reports.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
