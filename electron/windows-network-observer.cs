using System;
using System.Collections.Generic;
using System.Globalization;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Threading;

public static class NetworkObserver
{
    private const ushort IPv4 = 2;
    private const byte HardwareInterface = 1;
    private const byte FilterInterface = 2;
    private const byte EndPointInterface = 128;
    private static readonly object Output = new object();
    private static string lastWiredLink;
    private static readonly Timer ChangeTimer = new Timer(_ => Publish(), null, Timeout.Infinite, Timeout.Infinite);
    // Network List Manager can finish identifying the network after DHCP.
    private static readonly Timer SettleTimer = new Timer(_ => Publish(), null, Timeout.Infinite, Timeout.Infinite);
    private static readonly NotifyCallback Notify = (context, row, kind) => ScheduleRefresh();
    private static readonly NotifyCallback InterfaceChanged = (context, row, kind) =>
    {
        if (row != IntPtr.Zero)
        {
            var header = (IpInterfaceHeader)Marshal.PtrToStructure(row, typeof(IpInterfaceHeader));
            lock (Output)
            {
                PublishWiredLink();
                if (header.Index > 0 && !HasPhysicalLink((int)header.Index))
                    Console.WriteLine("D\t" + header.Index.ToString(CultureInfo.InvariantCulture));
            }
        }
        ScheduleRefresh();
    };
    private static readonly List<IntPtr> Registrations = new List<IntPtr>();
    private static readonly Guid ManagerClass = new Guid("DCB00C01-570F-4A9B-8D69-199FDBA5723B");

    private static void ScheduleRefresh()
    {
        ChangeTimer.Change(120, Timeout.Infinite);
        SettleTimer.Change(850, Timeout.Infinite);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IpInterfaceHeader
    {
        public ushort Family;
        public ulong Luid;
        public uint Index;
    }

    [ComImport, Guid("DCB00007-570F-4A9B-8D69-199FDBA5723B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface INetworkConnectionEvents
    {
        void NetworkConnectionConnectivityChanged(Guid connectionId, uint connectivity);
        void NetworkConnectionPropertyChanged(Guid connectionId, uint flags);
    }

    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class ConnectionEvents : INetworkConnectionEvents
    {
        public void NetworkConnectionConnectivityChanged(Guid connectionId, uint connectivity) { ScheduleRefresh(); }
        public void NetworkConnectionPropertyChanged(Guid connectionId, uint flags) { ScheduleRefresh(); }
    }

    [ComImport, Guid("DCB00000-570F-4A9B-8D69-199FDBA5723B"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
    private interface INetworkListManager
    {
        void GetNetworks();
        void GetNetwork();
        IEnumNetworkConnections GetNetworkConnections();
    }

    [ComImport, Guid("DCB00006-570F-4A9B-8D69-199FDBA5723B"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
    private interface IEnumNetworkConnections
    {
        void GetNewEnum();
        [PreserveSig] int Next(uint count, out INetworkConnection item, ref uint fetched);
    }

    [ComImport, Guid("DCB00005-570F-4A9B-8D69-199FDBA5723B"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
    private interface INetworkConnection
    {
        INetwork GetNetwork();
        void IsConnectedToInternet();
        void IsConnected();
        void GetConnectivity();
        void GetConnectionId();
        Guid GetAdapterId();
    }

    [ComImport, Guid("DCB00002-570F-4A9B-8D69-199FDBA5723B"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
    private interface INetwork
    {
        [return: MarshalAs(UnmanagedType.BStr)] string GetName();
        void SetName();
        void GetDescription();
        void SetDescription();
        Guid GetNetworkId();
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct InterfaceRow
    {
        public ulong Luid;
        public uint Index;
        public Guid AdapterId;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 257)] public string Alias;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 257)] public string Description;
        public uint AddressLength;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 32)] public byte[] PhysicalAddress;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 32)] public byte[] PermanentAddress;
        public uint Mtu, Type, TunnelType, MediaType, PhysicalMedium, AccessType, DirectionType;
        public byte Flags;
        public uint OperStatus, AdminStatus, MediaState;
        public Guid NetworkGuid;
        public uint ConnectionType;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 20)] public ulong[] Counters;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct InterfaceTable
    {
        public uint Count;
        public InterfaceRow First;
    }

    [DllImport("iphlpapi.dll")]
    private static extern uint GetIfTable2(out IntPtr table);
    [DllImport("iphlpapi.dll")]
    private static extern void FreeMibTable(IntPtr table);
    [DllImport("iphlpapi.dll")]
    private static extern uint GetIfEntry2(ref InterfaceRow row);

    private static bool IsPhysicalAdapter(InterfaceRow row)
    {
        return (row.Flags & (HardwareInterface | FilterInterface | EndPointInterface)) == HardwareInterface;
    }

    private static bool HasPhysicalLink(int index)
    {
        var row = new InterfaceRow { Index = (uint)index };
        return GetIfEntry2(ref row) == 0 && IsPhysicalAdapter(row) && row.MediaState == 1;
    }

    private static string ReadWiredLink()
    {
        IntPtr table;
        if (GetIfTable2(out table) != 0 || table == IntPtr.Zero) return "?";
        try
        {
            int offset = Marshal.OffsetOf(typeof(InterfaceTable), "First").ToInt32();
            int size = Marshal.SizeOf(typeof(InterfaceRow));
            int count = Marshal.ReadInt32(table);
            bool unknown = false;
            for (int index = 0; index < count; index++)
            {
                var row = (InterfaceRow)Marshal.PtrToStructure(IntPtr.Add(table, offset + index * size), typeof(InterfaceRow));
                if (!IsPhysicalAdapter(row) || Medium((NetworkInterfaceType)row.Type) != "wired") continue;
                if (row.MediaState == 1) return "1";
                if (row.MediaState != 2) unknown = true;
            }
            return unknown ? "?" : "0";
        }
        finally { FreeMibTable(table); }
    }

    // The route response must never authorize Wi-Fi using a stale link snapshot.
    private static string PublishWiredLink()
    {
        string state = ReadWiredLink();
        if (state != lastWiredLink)
        {
            lastWiredLink = state;
            Console.WriteLine("L\t" + state);
        }
        return state;
    }

    private delegate void NotifyCallback(IntPtr context, IntPtr row, int kind);
    [DllImport("iphlpapi.dll")]
    private static extern uint NotifyIpInterfaceChange(ushort family, NotifyCallback callback, IntPtr context, bool initial, out IntPtr handle);
    [DllImport("iphlpapi.dll")]
    private static extern uint NotifyUnicastIpAddressChange(ushort family, NotifyCallback callback, IntPtr context, bool initial, out IntPtr handle);
    [DllImport("iphlpapi.dll")]
    private static extern uint NotifyRouteChange2(ushort family, NotifyCallback callback, IntPtr context, bool initial, out IntPtr handle);
    [DllImport("iphlpapi.dll")]
    private static extern uint CancelMibChangeNotify2(IntPtr handle);
    [DllImport("iphlpapi.dll")]
    private static extern uint GetBestInterface(uint destination, out uint index);

    private static string Encode(string value)
    {
        return Convert.ToBase64String(Encoding.UTF8.GetBytes(value ?? ""));
    }

    private static string Medium(NetworkInterfaceType type)
    {
        switch (type)
        {
            case NetworkInterfaceType.Ethernet:
            case NetworkInterfaceType.GigabitEthernet:
            case NetworkInterfaceType.FastEthernetFx:
            case NetworkInterfaceType.FastEthernetT:
                return "wired";
            case NetworkInterfaceType.Wireless80211:
                return "wireless";
            default:
                return null;
        }
    }

    private static Dictionary<int, string> Connected()
    {
        var adapters = new Dictionary<Guid, NetworkInterface>();
        foreach (var adapter in NetworkInterface.GetAllNetworkInterfaces())
        {
            Guid id;
            if (adapter.OperationalStatus == OperationalStatus.Up &&
                Medium(adapter.NetworkInterfaceType) != null && Guid.TryParse(adapter.Id, out id))
                adapters[id] = adapter;
        }
        var rows = new Dictionary<int, string>();
        Type cls = Type.GetTypeFromCLSID(ManagerClass, true);
        object managerObject = Activator.CreateInstance(cls);
        try
        {
            var manager = (INetworkListManager)managerObject;
            var connections = manager.GetNetworkConnections();
            try
            {
                uint fetched = 0;
                INetworkConnection connection;
                while (connections.Next(1, out connection, ref fetched) == 0 && fetched == 1)
                {
                    try
                    {
                        NetworkInterface adapter;
                        Guid adapterId = connection.GetAdapterId();
                        if (!adapters.TryGetValue(adapterId, out adapter)) continue;
                        INetwork network = connection.GetNetwork();
                        try
                        {
                            Guid networkId = network.GetNetworkId();
                            var properties = adapter.GetIPProperties();
                            var ipv4 = properties.GetIPv4Properties();
                            if (networkId == Guid.Empty || ipv4 == null || !HasPhysicalLink(ipv4.Index)) continue;
                            var addresses = new List<string>();
                            foreach (var address in properties.UnicastAddresses)
                            {
                                if (address.Address.AddressFamily != AddressFamily.InterNetwork ||
                                    address.DuplicateAddressDetectionState != DuplicateAddressDetectionState.Preferred ||
                                    address.Address.ToString().StartsWith("169.254.", StringComparison.Ordinal)) continue;
                                addresses.Add(address.Address.ToString());
                            }
                            if (addresses.Count == 0) continue;
                            addresses.Sort(StringComparer.Ordinal);
                            string row = String.Join(",", new[] {
                                networkId.ToString("D"), ipv4.Index.ToString(CultureInfo.InvariantCulture),
                                Medium(adapter.NetworkInterfaceType), Encode(network.GetName()),
                                String.Join(" ", addresses)
                            });
                            // If Windows reports multiple network profiles for one interface,
                            // ambiguous attribution is not used for authentication.
                            if (rows.ContainsKey(ipv4.Index) && rows[ipv4.Index] != row) rows[ipv4.Index] = "";
                            else rows[ipv4.Index] = row;
                        }
                        finally { Marshal.ReleaseComObject((object)network); }
                    }
                    finally { Marshal.ReleaseComObject((object)connection); }
                }
            }
            finally { Marshal.ReleaseComObject(connections); }
        }
        finally { Marshal.ReleaseComObject(managerObject); }
        return rows;
    }

    private static void Publish()
    {
        lock (Output)
        {
            try
            {
                var rows = Connected();
                string link = PublishWiredLink();
                Console.WriteLine("S\t" + String.Join(";", rows.Values) + "\t" + link);
            }
            catch (Exception) { Console.WriteLine("E"); }
        }
    }

    private static void Route(string id, string destination)
    {
        lock (Output)
        {
            var row = "";
            try
            {
                IPAddress address;
                uint index;
                if (IPAddress.TryParse(destination, out address) && address.AddressFamily == AddressFamily.InterNetwork &&
                    GetBestInterface(BitConverter.ToUInt32(address.GetAddressBytes(), 0), out index) == 0)
                    Connected().TryGetValue((int)index, out row);
            }
            catch (Exception) { row = ""; }
            string link = PublishWiredLink();
            if (!String.IsNullOrEmpty(row))
            {
                string medium = row.Split(',')[2];
                if (link == "?" || (medium == "wired") != (link == "1")) row = "";
            }
            Console.WriteLine("R\t" + id + "\t" + row);
        }
    }

    [MTAThread]
    private static void Main()
    {
        IntPtr handle;
        if (NotifyIpInterfaceChange(IPv4, InterfaceChanged, IntPtr.Zero, false, out handle) == 0) Registrations.Add(handle);
        if (NotifyUnicastIpAddressChange(IPv4, Notify, IntPtr.Zero, false, out handle) == 0) Registrations.Add(handle);
        if (NotifyRouteChange2(IPv4, Notify, IntPtr.Zero, false, out handle) == 0) Registrations.Add(handle);
        object managerObject = null;
        IConnectionPoint connectionPoint = null;
        int cookie = 0;
        try
        {
            managerObject = Activator.CreateInstance(Type.GetTypeFromCLSID(ManagerClass, true));
            var events = (IConnectionPointContainer)managerObject;
            Guid eventId = typeof(INetworkConnectionEvents).GUID;
            events.FindConnectionPoint(ref eventId, out connectionPoint);
            connectionPoint.Advise(new ConnectionEvents(), out cookie);
        }
        catch (COMException) { /* IP Helper and its settled refresh remain available. */ }
        Console.WriteLine("W\t" + Registrations.Count + "\t" + (cookie != 0 ? "1" : "0"));
        Publish();
        try
        {
            string line;
            while ((line = Console.ReadLine()) != null)
            {
                string[] parts = line.Split('\t');
                if (parts.Length == 3 && parts[0] == "R")
                {
                    int id;
                    if (Int32.TryParse(parts[1], out id)) Route(parts[1], parts[2]);
                }
                else if (line == "S") Publish();
            }
        }
        finally
        {
            if (cookie != 0) connectionPoint.Unadvise(cookie);
            if (connectionPoint != null) Marshal.ReleaseComObject(connectionPoint);
            if (managerObject != null) Marshal.ReleaseComObject(managerObject);
            foreach (var registration in Registrations) CancelMibChangeNotify2(registration);
            ChangeTimer.Dispose();
            SettleTimer.Dispose();
        }
    }
}
