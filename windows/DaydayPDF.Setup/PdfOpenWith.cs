using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace DaydayPDF.Setup;

internal static class PdfOpenWith
{
    internal const string FileExt = @"Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.pdf";
    internal const string Classes = @"Software\Classes";
    internal const string Mui = Classes + @"\Local Settings\Software\Microsoft\Windows\Shell\MuiCache";
    private static readonly StringComparer Same = StringComparer.OrdinalIgnoreCase;
    private static readonly Regex OldName = new(
        @"^(?:PdfEditor\.Preview(?:_DEV_[\d.]+_x64)?|(?:DaydayPDF|anfyPDF)\.Setup(?:_DEV_[\d.]+_x64)?|(?:DaydayPDF|anfyPDF)-[\d.]+-Setup)(?: \(\d+\))?\.exe$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private static RegistryKey? Open(RegistryKey parent, string name, bool writable = false)
    {
        try { return parent.OpenSubKey(name, writable); }
        catch (Exception e) when (e is UnauthorizedAccessException or System.Security.SecurityException) { return null; }
    }

    private static string? CommandFile(RegistryKey? key)
    {
        using var command = key is null ? null : Open(key, @"shell\open\command");
        if (command?.GetValue("") is not string value) return null;
        var match = Regex.Match(value.TrimStart(), "^\"([^\"]+\\.exe)\"(?:\\s|$)|^(.+?\\.exe)(?:\\s|$)", RegexOptions.IgnoreCase);
        return match.Success ? Environment.ExpandEnvironmentVariables(match.Groups[1].Success ? match.Groups[1].Value : match.Groups[2].Value) : null;
    }

    private static bool OldProduct(string? value) =>
        Same.Equals(value, "PdfEditor.Preview") || Same.Equals(value, "DaydayPDF.Setup");

    private static bool OwnedAlias(string name, string? target, RegistryKey? cache, string executable)
    {
        if (Same.Equals(name, Path.GetFileName(executable))) return false;
        bool known = OldName.IsMatch(name);
        if (target is null || !Path.IsPathFullyQualified(target) || target.StartsWith(@"\\", StringComparison.Ordinal)) return known;
        bool cached = OldProduct(cache?.GetValue(target + ".ApplicationCompany") as string) ||
            OldProduct(cache?.GetValue(target + ".FriendlyAppName") as string);
        if (!known && !cached && !new[] { "daydayDev.exe", "PdfEditor.exe", "PdfEditors.exe", "PDF 편집기.exe", "anfyPDF.exe" }.Contains(name, Same)) return false;
        if (!File.Exists(target)) return known || cached;
        try
        {
            var info = FileVersionInfo.GetVersionInfo(target);
            return OldProduct(info.ProductName) || OldProduct(info.CompanyName) || OldProduct(info.FileDescription) ||
                ((Same.Equals(info.OriginalFilename, "PdfEditor.Preview.dll") || Same.Equals(info.OriginalFilename, "DaydayPDF.Setup.dll") || Same.Equals(info.OriginalFilename, "anfyPDF.Setup.dll") || Same.Equals(info.OriginalFilename, "anfyPDF.dll")) &&
                 (Same.Equals(info.ProductName, "anfyPDF") || Same.Equals(info.ProductName, "DaydayPDF")));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception) { return false; }
    }

    internal static void SetEditorCommand(RegistryKey app, string executable)
    {
        string icon = executable + ",0";
        app.SetValue("FriendlyAppName", "anfyPDF");
        using var metadata = app.CreateSubKey("Application");
        metadata.SetValue("ApplicationName", "anfyPDF");
        metadata.SetValue("ApplicationIcon", icon);
        using var defaultIcon = app.CreateSubKey("DefaultIcon");
        defaultIcon.SetValue("", icon);
        using var command = app.CreateSubKey(@"shell\open\command");
        command.SetValue("", $"\"{executable}\" \"%1\"");
    }

    internal static void Clean(RegistryKey user, string executable, string? legacyEditor = null)
    {
        using var apps = user.CreateSubKey(Classes + @"\Applications");
        using var cache = Open(user, Mui, writable: true);
        var hidden = new HashSet<string>(Same) { "DaydayPDF.Setup.exe", "anfyPDF.Setup.exe" };
        var registered = apps.GetSubKeyNames().ToHashSet(Same);
        foreach (string name in registered)
        {
            using var app = Open(apps, name);
            string? target = CommandFile(app);
            bool oldEditor = legacyEditor != null && Same.Equals(name, Path.GetFileName(legacyEditor)) &&
                (Same.Equals(target, legacyEditor) || Same.Equals(target, executable));
            if (oldEditor)
            {
                using var alias = Open(apps, name, writable: true);
                if (alias != null) SetEditorCommand(alias, executable);
            }
            if (oldEditor || OwnedAlias(name, target, cache, executable)) hidden.Add(name);
        }
        foreach (string name in hidden)
        {
            using var app = registered.Contains(name) ? Open(apps, name, writable: true) : apps.CreateSubKey(name);
            if (app is null) continue;
            app.SetValue("NoOpenWith", "");
            using var types = Open(app, "SupportedTypes", writable: true);
            types?.DeleteValue(".pdf", false);
        }

        bool HiddenName(string name) => hidden.Contains(name) || (!registered.Contains(name) && OldName.IsMatch(name));
        bool OldProgId(string id)
        {
            if (Same.Equals(id, "DaydayPDF.Document")) return false;
            const string prefix = @"Applications\";
            if (id.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return HiddenName(id[prefix.Length..]);
            if (id.Contains('\\') || id.Length == 0) return false;
            using var handler = Open(user, Classes + "\\" + id);
            string? target = CommandFile(handler);
            return target != null && (Same.Equals(target, executable) || OwnedAlias(Path.GetFileName(target), target, cache, executable));
        }
        foreach (string pdf in new[] { FileExt, Classes + @"\.pdf", Classes + @"\SystemFileAssociations\.pdf" })
        {
            using var ids = Open(user, pdf + @"\OpenWithProgids", writable: true);
            if (ids != null) foreach (string id in ids.GetValueNames().Where(OldProgId)) ids.DeleteValue(id, false);
            using var list = Open(user, pdf + @"\OpenWithList", writable: true);
            if (list is null) continue;
            foreach (string key in list.GetSubKeyNames().Where(HiddenName)) list.DeleteSubKeyTree(key, false);
            var slots = list.GetValueNames().Where(slot => slot.Length == 1 && list.GetValue(slot) is string name && HiddenName(name)).ToArray();
            if (slots.Length == 0) continue;
            if (list.GetValue("MRUList") is string order)
                list.SetValue("MRUList", string.Concat(order.Where(c => !slots.Contains(c.ToString(), Same))));
            foreach (string slot in slots) list.DeleteValue(slot, false);
        }
        using var choice = Open(user, FileExt + @"\UserChoice");
        if (choice?.GetValue("ProgId") is string active && OldProgId(active))
        {
            using var alias = Open(user, Classes + "\\" + active, writable: true);
            if (alias != null) SetEditorCommand(alias, executable);
        }
        if (cache != null)
            foreach (string field in new[] { ".FriendlyAppName", ".ApplicationCompany" })
                if (cache.GetValue(executable + field) is string old && old != "anfyPDF") cache.SetValue(executable + field, "anfyPDF");
    }
}
