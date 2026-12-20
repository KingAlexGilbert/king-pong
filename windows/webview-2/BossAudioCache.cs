using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;

namespace KingPongWebView2
{
    // One fixed Pages asset; JavaScript never supplies a URL/path.
    internal sealed class BossAudioCache
    {
        internal const string Url = "https://kingalexgilbert.github.io/king-pong/audio/secret-boss-v1.ogg";
        internal const string Hash = "2e88685119d386d9597cf62930a9335a4e894f599f4d580770cad7b4e2734167";
        internal const int Size = 684920;
        int busy;
        static byte[] Read(Stream input)
        {
            byte[] bytes = new byte[Size];
            var clock = Stopwatch.StartNew();
            int offset = 0;
            while (offset < bytes.Length)
            {
                int n = input.Read(bytes, offset, bytes.Length - offset);
                if (n <= 0 || clock.ElapsedMilliseconds > 10000)
                    throw new IOException("Audio truncated or timed out.");
                offset += n;
            }
            if (input.ReadByte() != -1 || clock.ElapsedMilliseconds > 10000)
                throw new IOException("Audio too long or timed out.");
            using (var hash = SHA256.Create())
            {
                string actual = BitConverter.ToString(hash.ComputeHash(bytes)).Replace("-", "");
                if (!string.Equals(actual, Hash, StringComparison.OrdinalIgnoreCase))
                    throw new IOException("Audio integrity check failed.");
            }
            return bytes;
        }

        static void Save(string path, byte[] bytes)
        {
            string directory = Path.GetDirectoryName(path);
            Directory.CreateDirectory(directory);
            string temporary = Path.Combine(directory, Path.GetRandomFileName());
            var output = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            try
            {
                using (output) output.Write(bytes, 0, bytes.Length);
                if (File.Exists(path))
                    File.Replace(temporary, path, null);
                else
                    File.Move(temporary, path);
            }
            finally
            {
                File.Delete(temporary);
            }
        }

        static byte[] Track()
        {
            string root = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string directory = Path.Combine(root, "KingPong", "Cache");
            string path = Path.Combine(directory, "secret-boss-v1.ogg");
            try
            {
                using (var input = File.OpenRead(path)) return Read(input);
            }
            catch (IOException)
            {
            }
            catch (UnauthorizedAccessException)
            {
            }
            var request = (HttpWebRequest)WebRequest.Create(Url);
            request.AllowAutoRedirect = false;
            request.Timeout = 4000;
            request.ReadWriteTimeout = 4000;
            byte[] bytes;
            using (var response = (HttpWebResponse)request.GetResponse())
            {
                if (response.StatusCode != HttpStatusCode.OK)
                    throw new IOException();
                using (var input = response.GetResponseStream()) bytes = Read(input);
            }
            // Cache failure must not interrupt playback of verified bytes.
            try
            {
                Save(path, bytes);
            }
            catch (IOException)
            {
            }
            catch (UnauthorizedAccessException)
            {
            }
            return bytes;
        }

        internal void Load(string id, Action<string, string> emit)
        {
            if (id == null || !Regex.IsMatch(id, "\\A[A-Za-z0-9_-]{1,32}\\z") ||
                Interlocked.CompareExchange(ref busy, 1, 0) != 0)
                return;
            new Thread(() =>
            {
                string result = null;
                try { result = Convert.ToBase64String(Track()); }
                catch (Exception) { /* The game can continue without the optional track. */ }
                finally { Interlocked.Exchange(ref busy, 0); }
                emit(id, result);
            }) { IsBackground = true }.Start();
        }
    }
}
